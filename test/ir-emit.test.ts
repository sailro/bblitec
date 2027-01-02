/**
 * C++ emission of the IR (src/ir/emit-cpp.ts) over the bbl::ir runtime.
 * Each program compiles through the IR pipeline; the same source runs in
 * Node, and the generated C++ must print the same.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import { CompileError } from "../src/compiler/compile-error.js";
import { createCompilerProgram } from "../src/compiler/program.js";
import { compileIrSource } from "../src/ir/compile.js";
import {
    entriesOf,
    entryOf,
    formatHeld,
    heldEntry,
    heldEquals,
    heldMap,
    heldOptional,
    optionalOf,
} from "../src/ir/intrinsics.js";
import { lowerProgram } from "../src/ir/frontend.js";
import type { IrExpression } from "../src/ir/model.js";
import { analyzeStorage } from "../src/ir/storage.js";
import { walkFunction } from "../src/ir/walk.js";
import { holeTraps } from "./array-hole-traps.js";
import { operandOrderTraps } from "./operand-order-traps.js";
import {
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    pinnedVec3HeaderFlag,
    runGeneratedProgram,
    irRuntimeMacroFlags,
} from "./native-fixture.js";
import {
    irCorpusPrograms,
    nodeRun,
    nodeSettled,
} from "./language-construct-programs.js";

const native = optionalNativeFixtureTools(false);

/**
 * Compiles `cpp` natively as `ir-emit/<name>`, runs it and checks it prints
 * what `source` prints in Node, once its promise jobs ran where `settled`.
 * The source must complete, unless `uncaught`: then the program ends in the
 * error Node's run ends in, after the same output. `flags` join
 * `OBSERVE_CONSOLE_FLAGS`.
 */
async function expectNodeOutput(
    t: TestContext,
    name: string,
    cpp: string,
    source: string,
    options: {
        readonly settled?: boolean;
        readonly uncaught?: boolean;
        readonly flags?: readonly string[];
    } = {},
): Promise<void> {
    const expected = options.settled
        ? await nodeSettled(source)
        : nodeRun(source);
    if (!options.uncaught) assert.equal(expected.uncaught, undefined);
    const flags = [...OBSERVE_CONSOLE_FLAGS, ...(options.flags ?? [])];
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            if (expected.uncaught === undefined) {
                runGeneratedProgram(native!, `ir-emit/${name}`, cpp, {
                    expectedOutput: expected.stdout,
                    flags,
                });
                return;
            }
            assert.throws(
                () =>
                    runGeneratedProgram(native!, `ir-emit/${name}`, cpp, {
                        flags,
                    }),
                (error: Error) => {
                    assert.match(error.message, /exit 1 \(0x1\)/);
                    assert.ok(
                        error.message.includes(
                            `Uncaught application error: ${expected.uncaught}`,
                        ),
                        error.message,
                    );
                    assert.ok(
                        error.message.includes(`stdout:\n${expected.stdout}`),
                        error.message,
                    );
                    return true;
                },
            );
        },
    );
}

/** A statement no object `name` goes through, after which storage holds it dynamically: it may have a property only the run time names. */
const dynamically = (name: string): string =>
    `if (Math.random() > 2) Object.defineProperty(${name}, String(${name}), { value: 1 });`;

test("a parameter typed as a module's namespace takes it, or an object in its place", (t) => {
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "namespace-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "ops.ts"),
        "export function count(): number { return 1; }",
    );
    const { cpp } = compileIrSource(
        `
import * as ops from "./ops";
const run = (given: typeof ops): number => given.count();
console.log(run({ count: () => 2 }), run(ops));
`,
        { fileName: join(root, "main.ts") },
    );
    if (!native) return t.skip("no native tools");
    runGeneratedProgram(native, "ir-emit/namespace", cpp, {
        expectedOutput: "2 1\n",
        flags: OBSERVE_CONSOLE_FLAGS,
    });
});

test("a default export of a name holds its value then, a `let` written later included", (t) => {
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "default-export-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "count.ts"),
        "let count = 1;\nexport default count;\nexport { count as live };\nexport function bump(): void { count++; }",
    );
    writeFileSync(
        join(root, "kept.ts"),
        "const kept = { n: 1 };\nexport default kept;\nexport function bumpKept(): void { kept.n = 2; }",
    );
    writeFileSync(
        join(root, "again.ts"),
        'export { default as again } from "./count";',
    );
    const { cpp } = compileIrSource(
        `
import count, { bump, live } from "./count";
import kept, { bumpKept } from "./kept";
import { again } from "./again";
import * as module from "./count";
bump();
bumpKept();
const read = (): number => count;
console.log(count, live, kept.n, again, module.default, read());
`,
        { fileName: join(root, "main.ts") },
    );
    if (!native) return t.skip("no native tools");
    runGeneratedProgram(native, "ir-emit/default-export", cpp, {
        expectedOutput: "1 2 2 1 1 1\n",
        flags: OBSERVE_CONSOLE_FLAGS,
    });
});

test("a chain of stores evaluates each place before the stores inside it, as Node does", (t) => {
    const source = `
interface Item { v: number; next: Item | null }
class Queue {
    head: Item;
    tail: Item;
    constructor() { this.head = this.tail = { v: 0, next: null }; }
    push(v: number): void {
        const item: Item = { v, next: null };
        this.tail.next = this.tail = item;
    }
}
const queue = new Queue();
for (const v of [1, 2, 3]) queue.push(v);
const seen: number[] = [];
for (let at: Item | null = queue.head; at && seen.length < 9; at = at.next) seen.push(at.v);
console.log(seen.join());

interface Box { n: number; x?: Box; y?: Box }
let a: Box = { n: 1 };
const first = a;
a.x = a = { n: 2 };
console.log(first.x === a, a.x === undefined);

const b: Box = { n: 3 };
const other: Box = { n: 4 };
const second = a;
a.x = b.y = a = other;
console.log(second.x === other, b.y === other, other.x === undefined);

const swap = (): Box => { a = b; return { n: 5 }; };
a.x = b.x = swap();
console.log(other.x?.n, b.x?.n, a === b);

let reads = 0;
class Held {
    box: Box = { n: 6 };
    get item(): Box { reads++; return this.box; }
    set item(box: Box) { this.box = { n: 7 }; box.n++; }
}
const held = new Held();
const kept = held.box;
held.box.x = held.item = { n: 8 };
console.log(kept.x?.n, held.box.x === undefined, reads);
b.x = held.item.y = held.box.x = { n: 10 };
console.log(b.x.n, held.box.y === b.x, held.box.x === b.x, reads);
`;
    const { cpp } = compileIrSource(source, { fileName: "store-chain.ts" });
    return expectNodeOutput(t, "store-chain", cpp, source);
});

test("the clauses of a switch share their scope, as Node does", (t) => {
    const source = `
function fall(k: number): string {
    let s = "";
    const held: (() => string)[] = [];
    switch (k) {
        case 0:
            let y = 1;
            const label = "k" + k;
            held.push(() => label + y);
            s += y;
        case 1:
            y = 5;
            s += y;
            if (k === 0) held.push(() => label + (y += 1));
            break;
        default: {
            let y = 9;
            s += y;
        }
    }
    return s + held.map((read) => read()).join();
}
console.log(fall(0), fall(2));
try { console.log(fall(1)); } catch (error) { console.log((error as Error).name, (error as Error).message); }
function own(k: number): number {
    switch (k) {
        case 0: { let y = 1; return y; }
        case 1: let y = 2; y++; return y;
        case 2: return twice(k);
        default: return -1;
    }
    function twice(n: number): number { return 2 * n; }
}
console.log(own(0), own(1), own(2), own(3));
`;
    const { cpp } = compileIrSource(source, { fileName: "switch-scope.ts" });
    return expectNodeOutput(t, "switch-scope", cpp, source);
});

test("a function value of one switch clause that another reads refuses", () => {
    assert.throws(
        () =>
            compileIrSource(
                `
function pick(k: number): () => number {
    switch (k) {
        case 0:
            function one(): number { return 1; }
        default:
            return one;
    }
}
console.log(pick(1)());
`,
                { fileName: "switch-function.ts" },
            ),
        /A function one clause of a switch declares and another reads as a value/,
    );
});

test("a program string that spells native code leaves the declarations as another string does", (t) => {
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "payload-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "rows.ts"),
        `
export interface Row { leaf: { n: number }; more: Row[] }
export const rows: Row[] = [];
export function put(n: number): void { rows.push({ leaf: { n }, more: [] }); }
export const held: (() => number)[] = [];
export function hold(n: number): void { held.push(() => n * rows.length); }
`,
    );
    const compile = (text: string) =>
        [
            ...compileIrSource(
                `
import { put, rows, hold, held } from "./rows";
const later = (d: any): any => d.a;
put(performance.now()); hold(2);
export function label(): string { return ${JSON.stringify(text)}; }
document.title = label() + rows.length + held.length + later(JSON.parse('{"a":1}'));
`,
                { fileName: join(root, "main.ts") },
            ).cppFiles,
        ].map(([file, cpp]) => [
            file,
            cpp.replaceAll(JSON.stringify(text), '"text"'),
        ]);
    for (const text of [
        "read_native<native_0>( read_member<&native_1::",
        "native_0{ native_1{ env_0{ env_1{",
        "cache_0 cache_1 cache_0_0 cache_1_0",
    ])
        assert.deepEqual(compile(text), compile("z".repeat(text.length)), text);
});

test("a body edit leaves other modules and shared declarations byte-identical", async (t) => {
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "body-edit-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const moduleSource = (name: string, change = "") => `
export function ${name}(values: number[], x: number, item: { bonus: number }) {
    ${change}
    for (const n of values) { if (n === x) break; x += n; }
    const add = (n: number) => x + n;
    return add(item.bonus);
}`;
    writeFileSync(join(root, "second.ts"), moduleSource("second"));
    const compile = (change: string) => {
        writeFileSync(join(root, "first.ts"), moduleSource("first", change));
        return compileIrSource(
            `
import { first } from "./first";
import { second } from "./second";
const item = { bonus: 3 };
${dynamically("item")}
console.log(first([1, 2], 1, item), second([1, 2], 1, item));
`,
            { fileName: join(root, "main.ts") },
        );
    };
    const { cppFiles, cpp } = compile("");
    const caches = [
        ...cpp.matchAll(
            /inline bbl::ir::PropertyCache& (cache_\w+)\(\) \{ return (caches_\w+)::property\(\d+\); \}/g,
        ),
    ];
    assert.ok(caches.length >= 2);
    assert.equal(new Set(caches.map((m) => m[1])).size, caches.length);
    for (const [, , block] of caches)
        assert.ok(cpp.includes(`${block}::reset();`));
    assert.ok(cppFiles.has("sources/second.cpp"));
    for (const change of [
        "console.log(item.bonus);",
        "while (x < 0) x++;",
        "console.log(x++, x++);",
        "const term = x * x; x += term;",
    ]) {
        const next = compile(change).cppFiles;
        assert.deepEqual([...next.keys()], [...cppFiles.keys()]);
        assert.deepEqual(
            [...next.keys()].filter(
                (file) => next.get(file) !== cppFiles.get(file),
            ),
            ["sources/first.cpp"],
            change,
        );
    }
    assert.deepEqual(compile("").cppFiles, cppFiles);
    await t.test("standalone captures and caches", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-emit/body-edit", cpp, {
            expectedOutput: "4 4\n",
            flags: OBSERVE_CONSOLE_FLAGS,
        });
    });
});

test("constants of literals are constexpr whatever ran before them, and one read ahead of its declaration keeps its check", async (t) => {
    const source = `
const holder = { value: 3, read() { return this.value; } };
const dynamic = holder.read();
const SCALE = 2.5;
const NEG_ZERO = -0;
const DOUBLE = SCALE * 2;
const FLAG = !0;
const POWER = SCALE ** 2;
const RATIO = SCALE / 0;
function early() { return LATE + 1; }
let failed = "";
try { early(); } catch { failed = "unset"; }
const LATE = 7;
console.log(dynamic, SCALE, Object.is(NEG_ZERO, -0), DOUBLE, FLAG, POWER, RATIO, failed, early());
`;
    const { cpp } = compileIrSource(source, { fileName: "constants.ts" });
    assert.match(cpp, /^inline constexpr double g\d+_SCALE = 2\.5;$/m);
    assert.match(cpp, /^inline constexpr double g\d+_NEG_ZERO = -0\.0;$/m);
    assert.match(cpp, /^inline constexpr double g\d+_DOUBLE = 5\.0;$/m);
    assert.match(cpp, /^inline constexpr bool g\d+_FLAG = true;$/m);
    // Nothing initializes or resets a constant of the generated code.
    assert.doesNotMatch(
        cpp,
        /g\d+_(?:SCALE|NEG_ZERO|DOUBLE|FLAG)(?:\.init\(|\.ref\(| = \{\})/,
    );
    // A power is the platform's, and C++ has no constant of a division by zero.
    assert.doesNotMatch(cpp, /constexpr \w+ g\d+_(?:POWER|RATIO|LATE)\b/);
    assert.match(cpp, /^thread_local bbl::ir::Binding<double> g\d+_LATE;$/m);
    assert.match(cpp, /g\d+_LATE\.ref\("LATE"\)/);
    await expectNodeOutput(t, "constants", cpp, source);

    // A module of an import cycle runs a function of the module importing
    // it before that module's statements: the constant it reads keeps its
    // check, the others of both modules are constants of every unit.
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "constants-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "first.ts"),
        `
import { early } from "./second";
export const READ_EARLY = 3;
export const FREE = 0.25;
export function readEarly(): number { return READ_EARLY; }
export const seen = early;
`,
    );
    writeFileSync(
        join(root, "second.ts"),
        `
import { readEarly } from "./first";
let found = "";
try { found = String(readEarly()); } catch { found = "unset"; }
export const STEP = 0.5;
export const early = found;
`,
    );
    const cycle = compileIrSource(
        `
import { seen, readEarly, READ_EARLY, FREE } from "./first";
import { STEP } from "./second";
console.log(seen, readEarly(), READ_EARLY, FREE, STEP);
`,
        { fileName: join(root, "main.ts") },
    );
    assert.match(
        cycle.cpp,
        /^thread_local bbl::ir::Binding<double> g\w+_READ_EARLY;$/m,
    );
    assert.match(cycle.cpp, /^inline constexpr double g\w+_FREE = 0\.25;$/m);
    assert.match(cycle.cpp, /^inline constexpr double g\w+_STEP = 0\.5;$/m);
    const units = [...cycle.cppFiles.values()].join("\n");
    assert.match(units, /^inline constexpr double g\w+_FREE = 0\.25;$/m);
    assert.doesNotMatch(units, /thread_local [^;\n]*g\w+_(?:FREE|STEP)\b/);
    await t.test("the cycle prints as it runs", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-emit/constants-cycle", cycle.cpp, {
            expectedOutput: "unset 3 3 0.25 0.5\n",
            flags: OBSERVE_CONSOLE_FLAGS,
        });
    });
});

test("a constant read by a function value bound after a function that reads its binding ran keeps its check", (t) => {
    // `callEarly` ran, and failed, before `early` held its function: its
    // next run calls that function, which reads `LATE` ahead of it.
    const source = `
function callEarly(): number { const f = early; return f(); }
try { callEarly(); } catch {}
const early = () => LATE;
let failed = "";
try { callEarly(); } catch { failed = "unset"; }
const LATE = 7;
console.log(failed, callEarly());
`;
    const { cpp } = compileIrSource(source, { fileName: "rebound.ts" });
    assert.doesNotMatch(cpp, /constexpr \w+ g\d+_LATE\b/);
    assert.match(cpp, /^thread_local bbl::ir::Binding<double> g\d+_LATE;$/m);
    assert.match(cpp, /g\d+_LATE\.ref\("LATE"\)/);
    return expectNodeOutput(t, "constants-rebound", cpp, source);
});

test("a constant whose initializer runs code is a binding no read checks where every read follows its declaration, and a function reads a checked one once", (t) => {
    // `guarded` is read by a function value made before its declaration,
    // which a throw of its initializer would leave to run; `late` by
    // functions that ran before it.
    const source = `
let calls = 0;
const hooks: (() => number)[] = [];
hooks.push(() => guarded[0]! + 1);
const guarded = new Float64Array(1);
const table = new Float64Array(4);
for (let i = 0; i < 4; i++) table[i] = i * 1.5;
const scale = Math.sqrt(16);
const names = ["a", "b"];
function sum(): number {
    let t = 0;
    for (let i = 0; i < 4; i++) t += table[i]! * scale;
    return t + names.length;
}
function tick(): number { return ++calls; }
function early(): number { return late[0]! + late[1]! + late.length; }
function guard(k: number): number {
    if (k > 100) return 0;
    const first = late[0]!;
    return first + late[1]! + late.length;
}
function bump(): number {
    calls++;
    return late[0]! + late[1]!;
}
function mixed(): number { return tick() + late[0]! + late[1]!; }
let order = "";
try { early(); } catch { order += "e"; }
try { order += guard(200); order += guard(1); } catch { order += "g"; }
try { bump(); } catch { order += "b" + calls; }
try { mixed(); } catch { order += "m" + calls; }
const late = new Float64Array(2);
late[1] = 3;
console.log(sum(), order, early(), guard(1), bump(), mixed(), hooks[0]!(), calls);
`;
    const { cpp } = compileIrSource(source, { fileName: "settled.ts" });
    assert.match(
        cpp,
        /^thread_local bbl::js::InitializedBinding<bbl::js::TypedArray<double>> g\d+_table;$/m,
    );
    assert.match(
        cpp,
        /^thread_local bbl::js::InitializedBinding<double> g\d+_scale;$/m,
    );
    assert.match(
        cpp,
        /^inline bbl::js::InitializedBinding<bbl::js::Array<std::string>>& g\d+_names\(\) \{/m,
    );
    assert.doesNotMatch(
        cpp,
        /bbl::ir::Binding<[^\n]*> g\d+_(?:table|scale|names)\b/,
    );
    for (const checked of ["guarded", "late"])
        assert.match(
            cpp,
            new RegExp(
                `^thread_local bbl::ir::Binding<bbl::js::TypedArray<double>> g\\d+_${checked};$`,
                "m",
            ),
        );
    // The function's first read of the binding is the one check: where
    // the statement that reads it first starts with it, after what runs
    // before that statement.
    const body = (name: string): string => {
        const match = new RegExp(
            `^double f\\d+_${name}\\([^\\n]*\\) \\{\\n((?:    [^\\n]*\\n)*)\\}$`,
            "m",
        ).exec(cpp);
        assert.ok(match, name);
        return match[1]!;
    };
    const reads = (text: string): number =>
        text.split('.ref("late")').length - 1;
    assert.match(
        body("early"),
        /^ {4}\[\[maybe_unused\]\] auto& (t\d+) = g\d+_late\.ref\("late"\);\n {4}return [^\n]*\1[^\n]*\1[^\n]*\1[^\n]*;\n$/,
    );
    assert.match(
        body("guard"),
        /^ {4}if \([^\n]*\) \{\n {8}return 0\.0;\n {4}\}\n {4}\[\[maybe_unused\]\] auto& t\d+ = g\d+_late\.ref\("late"\);\n/,
    );
    assert.match(
        body("bump"),
        /^ {4}g\d+_calls\.ref\("calls"\) \+= 1\.0;\n {4}\[\[maybe_unused\]\] auto& t\d+ = g\d+_late\.ref\("late"\);\n/,
    );
    for (const name of ["early", "guard", "bump"])
        assert.equal(reads(body(name)), 1, name);
    // A call runs before the statement's first read: each read checks.
    assert.equal(reads(body("mixed")), 2);
    assert.doesNotMatch(body("mixed"), /auto& t\d+ = g\d+_late/);
    return expectNodeOutput(t, "settled", cpp, source);
});

test("a compound element store reads its element before the checked constant its value reads", (t) => {
    // The getter of `store.v` runs before the read of `late` fails.
    const source = `
const seen: string[] = [];
const store: Record<string, number> = {};
Object.defineProperty(store, "v", {
    get() { seen.push("get"); return 1; },
    set(n: number) { seen.push("set " + n); },
});
function add(obj: Record<string, number>, k: string): number {
    obj[k] += late[0]!;
    return late[1]!;
}
try { add(store, "v"); } catch { seen.push("unset"); }
const late = new Float64Array(2);
late[0] = 2;
late[1] = 3;
console.log(add(store, "v"), seen.join());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "settled-element-store.ts",
    });
    assert.match(cpp, /g\d+_late\.ref\("late"\)/);
    assert.doesNotMatch(cpp, /auto& t\d+ = g\d+_late\.ref\("late"\)/);
    return expectNodeOutput(t, "settled-element-store", cpp, source);
});

test("a method call reads its receiver before the checked constant its argument reads", (t) => {
    // The call on `null` fails before the read of `late` or `lateScalar` does.
    const source = `
function append(arr: number[] | null): number {
    (arr as number[]).push(late[0]!);
    return late[1]!;
}
function appendScalar(arr: number[] | null): number {
    (arr as number[]).push(lateScalar);
    return lateScalar;
}
let order = "";
try { append(null); } catch (error) { order += (error as Error).name; }
try { appendScalar(null); } catch (error) { order += "," + (error as Error).name; }
const late = new Float64Array(2);
late[1] = 3;
const lateScalar = Math.floor(4.9);
const list: number[] = [];
console.log(order, append(list), appendScalar(list), list.join());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "settled-receiver.ts",
    });
    assert.match(cpp, /g\d+_late\.ref\("late"\)/);
    assert.match(cpp, /g\d+_lateScalar\.ref\("lateScalar"\)/);
    assert.doesNotMatch(cpp, /^ {4}auto& t\d+ = g\d+_late\.ref\("late"\);/m);
    assert.doesNotMatch(
        cpp,
        /^ {4}auto& t\d+ = g\d+_lateScalar\.ref\("lateScalar"\);/m,
    );
    return expectNodeOutput(t, "settled-receiver", cpp, source);
});

test("the access sites of a unit share one block of inline caches their thread makes at its first access", (t) => {
    const source = `
class Counter {
    total = 0;
    bump(by: number): number { this.total += by; return this.total; }
}
const plain = { bonus: 3 };
${dynamically("plain")}
const doubler = { bump: (by: number) => by * 2 };
${dynamically("doubler")}
const counters: { bump(by: number): number }[] = [new Counter(), doubler];
function sum(item: { bonus: number }): number {
    let total = item.bonus;
    for (const counter of counters) total += counter.bump(2);
    return total;
}
console.log(sum(plain), sum({ bonus: 1 }), sum(plain));
`;
    const { cpp } = compileIrSource(source, { fileName: "site-caches.ts" });
    assert.doesNotMatch(cpp, /thread_local [^;\n]*Cache\b/);
    const block =
        /^using (caches_\w+) = bbl::ir::SiteCaches<\1_sites, (\d+), (\d+)>;$/m.exec(
            cpp,
        );
    assert.ok(block);
    const [, name, properties, methods] = block;
    // Each kind's sites index the block from zero, without a gap.
    for (const [kind, member, count] of [
        ["PropertyCache", "property", Number(properties)],
        ["MethodCache", "method", Number(methods)],
    ] as const) {
        assert.ok(count > 0, kind);
        assert.deepEqual(
            [
                ...cpp.matchAll(
                    new RegExp(
                        `^inline bbl::ir::${kind}& cache_\\d+\\(\\) \\{ return ${name}::${member}\\((\\d+)\\); \\}$`,
                        "gm",
                    ),
                ),
            ].map((site) => Number(site[1])),
            Array.from({ length: count }, (_, index) => index),
        );
    }
    assert.match(cpp, /bbl::ir::get(?:_in)?\(\w+, "bonus", cache_\d+\(\)\)/);
    assert.match(
        cpp,
        new RegExp(
            `bbl::ir::on_realm_exit\\(\\[\\] \\{[^\\n]*${name}::reset\\(\\);`,
        ),
    );
    return expectNodeOutput(t, "site-caches", cpp, source);
});

test("JSON.stringify of undefined or a function answers undefined, whatever its declared result", (t) => {
    const source = `
interface Tower { x: number; roof?: string; tint?: number[] }
const changed = (before: Tower, after: Tower): string[] => {
    const out: string[] = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const previous = (before as unknown as Record<string, unknown>)[key];
        const next = (after as unknown as Record<string, unknown>)[key];
        if (JSON.stringify(previous) === JSON.stringify(next)) continue;
        out.push(key);
    }
    return out;
};
console.log(changed({ x: 1, roof: "a" }, { x: 1, tint: [1, 2] }).join());
console.log(changed({ x: 1, roof: undefined }, { x: 2 }).join());
const given: unknown[] = [undefined, () => 1, null, "a", { b: [1] }];
for (const each of given) {
    const text = JSON.stringify(each);
    console.log(text === undefined, text ?? "none", JSON.stringify(each) ?? "none");
}
const known: number | undefined = given.length > 9 ? 1 : undefined;
console.log(JSON.stringify(known) === JSON.stringify(undefined), JSON.stringify([known]));
const document = JSON.parse('{"a":1}');
console.log(JSON.stringify(document.a), JSON.stringify(document.b) === undefined);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "stringify-nothing.ts",
    });
    return expectNodeOutput(t, "stringify-nothing", cpp, source);
});

test("a small function of numbers is defined inline in every unit that calls it or holds it as a value", async (t) => {
    const source = `
const HALF = 0.5;
function clamp01(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
function smooth(x: number): number { const t = clamp01(x); return t * t * (3 - 2 * t) * HALF; }
function count(n: number): number { return n <= 0 ? 0 : 1 + count(n - 1); }
const apply = (f: (x: number) => number, v: number) => f(v);
console.log(clamp01(1.5), smooth(0.25), apply(smooth, 0.75), [-1, 0.5, 2].map(clamp01), count(3));
`;
    const { cpp } = compileIrSource(source, { fileName: "leaves.ts" });
    for (const leaf of ["clamp01", "smooth"]) {
        // Its prototype and its one definition, both inline.
        const spelled = [
            ...cpp.matchAll(
                new RegExp(
                    `^(inline )?double f\\d+_${leaf}\\(.*\\)( \\{|;)$`,
                    "gm",
                ),
            ),
        ];
        assert.deepEqual(
            spelled.map((match) => [match[1], match[2]]),
            [
                ["inline ", ";"],
                ["inline ", " {"],
            ],
            leaf,
        );
    }
    // A function that calls itself stays out of line.
    assert.match(cpp, /^double f\d+_count\(.*\) \{$/m);
    assert.doesNotMatch(cpp, /^inline double f\d+_count\(/m);
    await expectNodeOutput(t, "leaves", cpp, source);

    // Every unit that reaches a leaf, also through another leaf only,
    // defines it with the constants it reads; no unit defines it out of line.
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "leaves-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "mix.ts"),
        `
export const WEIGHT = 0.25;
export function mix(a: number, b: number, t: number): number { return a + (b - a) * t * WEIGHT; }
export function blend(x: number): number { return mix(0, 8, x) + 1; }
`,
    );
    writeFileSync(
        join(root, "sum.ts"),
        `
import { blend } from "./mix";
export function sumBlend(values: number[]): number {
    let total = 0;
    for (const value of values) total += blend(value);
    return total;
}
`,
    );
    const split = compileIrSource(
        `
import { mix, blend } from "./mix";
import { sumBlend } from "./sum";
const apply = (f: (x: number) => number, v: number) => f(v);
console.log(mix(1, 3, 2), apply(blend, 1), sumBlend([0.5, 1]));
`,
        { fileName: join(root, "main.ts") },
    );
    const sum = split.cppFiles.get("sources/sum.cpp");
    assert.ok(sum, [...split.cppFiles.keys()].join());
    const reaching = [...split.cppFiles.values()].filter((unit) =>
        /f\d+_blend\(/.test(unit),
    );
    assert.ok(reaching.length >= 2 && reaching.includes(sum));
    for (const unit of reaching) {
        assert.match(unit, /^inline double f\d+_mix\(.*\) \{$/m);
        assert.match(unit, /^inline double f\d+_blend\(.*\) \{$/m);
        assert.match(unit, /^inline constexpr double g\w+_WEIGHT = 0\.25;$/m);
    }
    assert.doesNotMatch(
        [...split.cppFiles.values()].join("\n"),
        /^double f\d+_(?:mix|blend)\(/m,
    );
    await t.test(
        "the units' program prints as it runs",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/leaves-split", split.cpp, {
                expectedOutput: "2 3 5\n",
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("a unit filling a struct from a document defines what the structs its fields refer to list", (t) => {
    // Fields long enough for the readers of the structs to be apart.
    const names = Array.from(
        { length: 80 },
        (_, index) => `${"wide".repeat(500)}${index}`,
    );
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "filled-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "parent.ts"),
        `
interface Row { weight: number }
interface Child { rows: Row[] }
interface Wide { ${names.map((name) => `${name}?: number;`).join(" ")} }
export interface Parent { wide: Wide; child: Child }
export function weigh({ child }: Parent): void { child.rows.push({ weight: 3 }); }
`,
    );
    const { cppFiles } = compileIrSource(
        `
import { weigh, type Parent } from "./parent";
const parents: Parent[] = [
    { wide: {}, child: { rows: [{ weight: 1 }] } },
    JSON.parse(String('{"wide":{},"child":{"rows":[{"weight":2}]}}')) as Parent,
];
parents.forEach(weigh);
console.log(parents[1]!.child.rows.length, parents[1]!.wide.${names[0]});`,
        { fileName: join(root, "main.ts") },
    );
    const filling = [...cppFiles.values()].filter((unit) =>
        /read_member<&native_\d+::f\d+_child>/.test(unit),
    );
    assert.equal(filling.length, 1);
    assert.doesNotMatch(filling[0]!, /read_member<&native_\d+::f\d+_weight>/);
    assert.match(filling[0]!, /struct native_\d+ [^{]*\{[^}]*f\d+_weight/);
});

test("a small function of numbers with a loop and constant defaults is defined inline, its body taking the defaults as numbers", async (t) => {
    const noise = (exported: string) => `
${exported}const GAIN = 0.5;
function hash(x: number, y: number): number {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
${exported}function fbm(x: number, y: number, octaves = 4, flip = false): number {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    for (let i = 0; i < octaves; i++) {
        const sample = hash(Math.floor(x * frequency), Math.floor(y * frequency));
        if (sample < 0.01) continue;
        total += sample * amplitude;
        amplitude *= GAIN;
        frequency *= 2;
        if (total > 100) break;
    }
    return flip ? -total : total;
}
${exported}function twice(x: number): number { return fbm(x, 1) + fbm(x, 2, 3) + fbm(x, 2, undefined, true); }
`;
    // No argument, one, an undefined one, one only the run knows undefined
    // or not, and a call of the function as a value.
    const calls = `
const dynamic: unknown[] = [undefined, 2];
const apply = (f: (x: number, y: number, o?: number) => number, v: number) => f(v, 1, 2);
console.log(fbm(1.5, 2.5), fbm(1.5, 2.5, 6), fbm(1.5, 2.5, undefined), fbm(1.5, 2.5, 2, true), twice(0.75), apply(fbm, 3), fbm(1, 2, dynamic[0] as number | undefined), fbm(1, 2, dynamic[1] as number | undefined));
`;
    const source = noise("") + calls;
    const { cpp } = compileIrSource(source, { fileName: "leaf-loops.ts" });
    const numbers =
        /\[\[maybe_unused\]\] double l\w+_x, \[\[maybe_unused\]\] double l\w+_y, \[\[maybe_unused\]\] double l\w+_octaves, \[\[maybe_unused\]\] bool l\w+_flip/
            .source;
    const absent =
        /\[\[maybe_unused\]\] double l\w+_x, \[\[maybe_unused\]\] double l\w+_y, \[\[maybe_unused\]\] std::optional<double> l\w+_octaves_in, \[\[maybe_unused\]\] std::optional<bool> l\w+_flip_in/
            .source;
    // The body and the overload that binds the defaults: each one
    // prototype and one definition, all inline.
    const inlineOnly = (unit: string): void => {
        for (const parameters of [numbers, absent])
            assert.deepEqual(
                [
                    ...unit.matchAll(
                        new RegExp(
                            `^(inline )?double f\\w+_fbm\\(${parameters}\\)( \\{|;)$`,
                            "gm",
                        ),
                    ),
                ].map((match) => [match[1], match[2]]),
                [
                    ["inline ", ";"],
                    ["inline ", " {"],
                ],
            );
    };
    inlineOnly(cpp);
    assert.match(cpp, /^inline double f\d+_hash\(.*\) \{$/m);
    // The body's loop, over the default as the number it takes.
    assert.match(cpp, /^ {8}for \(; l\d+_i < l\d+_octaves; /m);
    assert.match(
        cpp,
        /^ {4}return f\d+_fbm\(l\d+_x, l\d+_y, l\d+_octaves_in\.has_value\(\) \? \*l\d+_octaves_in : double\(4\.0\), l\d+_flip_in\.has_value\(\) \? \*l\d+_flip_in : bool\(false\)\);$/m,
    );
    // A call giving numbers, or nothing, calls the body, the defaults its
    // constants; one that may give undefined calls the overload.
    for (const call of [
        /f\d+_fbm\(1\.5, 2\.5, double\(4\.0\), bool\(false\)\)/,
        /f\d+_fbm\(1\.5, 2\.5, double\(6\.0\), bool\(false\)\)/,
        /f\d+_fbm\(1\.5, 2\.5, double\(2\.0\), bool\(true\)\)/,
        /f\d+_fbm\(l\d+_x, 2\.0, double\(4\.0\), bool\(true\)\)/,
        /f\d+_fbm\(1\.0, 2\.0, bbl::ir::present<double>\([^\n]*?\), std::nullopt\)/,
    ])
        assert.match(cpp, call);
    await expectNodeOutput(t, "leaf-loops", cpp, source);

    // Units: each one that calls the function defines both with the shared
    // declarations, and none out of line.
    const directory = resolve("artifacts/ir-emit");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "leaf-loops-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(join(root, "noise.ts"), noise("export "));
    writeFileSync(
        join(root, "field.ts"),
        `
import { fbm } from "./noise";
export function field(values: number[]): number {
    let total = 0;
    for (const value of values) total += fbm(value, 1, 2);
    return total;
}
`,
    );
    const split = compileIrSource(
        `
import { fbm, twice } from "./noise";
import { field } from "./field";
console.log(fbm(1.5, 2.5), twice(0.75), field([0.5, 1.5]));
`,
        { fileName: join(root, "main.ts") },
    );
    const field = split.cppFiles.get("sources/field.cpp");
    assert.ok(field, [...split.cppFiles.keys()].join());
    const reaching = [...split.cppFiles.values()].filter((unit) =>
        /f\w+_fbm\(/.test(unit),
    );
    assert.ok(reaching.length >= 2 && reaching.includes(field));
    for (const unit of reaching) inlineOnly(unit);
    assert.doesNotMatch(
        [...split.cppFiles.values()].join("\n"),
        /^double f\w+_(?:fbm|hash)\(/m,
    );
    const expected = nodeRun(
        `${noise("")}
function field(values: number[]): number {
    let total = 0;
    for (const value of values) total += fbm(value, 1, 2);
    return total;
}
console.log(fbm(1.5, 2.5), twice(0.75), field([0.5, 1.5]));
`,
    );
    assert.equal(expected.uncaught, undefined);
    await t.test(
        "the units' program prints as it runs",
        { skip: !native },
        () => {
            runGeneratedProgram(
                native!,
                "ir-emit/leaf-loops-split",
                split.cpp,
                {
                    expectedOutput: expected.stdout,
                    flags: OBSERVE_CONSOLE_FLAGS,
                },
            );
        },
    );
});

test("a number converts to 32 bits as ToInt32 and ToUint32 do, whatever its size", (t) => {
    // Zeros, fractions, the 32-bit and 64-bit integer bounds on both
    // sides, integers a double holds exactly past them, and no number.
    const source = `
const values = [-0, -1.9, -2147483648, 2147483648, 4294967295, 4294967296, -4294967297.9, 9007199254740992 + 1, 1152921504606846976 + 1024, 1180591620717411303424 + 1048576, -9223372036854775808, 9223372036854775808, 1e300, NaN, Infinity, -Infinity];
function bits(v: number): string {
    return [v >>> 0, v | 0, ~v, v << 1, v >> 1, v >>> 31, Math.imul(v, 3)].join(" ");
}
const i32 = new Int32Array(1);
const u32 = new Uint32Array(1);
const i16 = new Int16Array(1);
const u8 = new Uint8Array(1);
for (const v of values) {
    i32[0] = v;
    u32[0] = v;
    i16[0] = v;
    u8[0] = v;
    console.log(bits(v), i32[0], u32[0], i16[0], u8[0]);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "to-int32.ts" });
    // The run converts: generation folds none of these.
    assert.match(cpp, /bbl::js::shift_right_unsigned\(l\d+_v, 0\.0\)/);
    assert.match(cpp, /bbl::js::bitwise_or\(l\d+_v, 0\.0\)/);
    assert.match(cpp, /bbl::js::math_imul\(l\d+_v, 3\.0\)/);
    return expectNodeOutput(t, "to-int32", cpp, source);
});

test("a shared selector re-reads live parameters, short circuits and keeps exceptions", (t) => {
    const chain = (same = false) =>
        Array.from(
            { length: 18 },
            (_, i) => `o.key === ${i} ? ${same ? 40 : i + 1} : `,
        ).join("") + (same ? "40" : "-1");
    const source = `
let reads = 0;
class Counter {
    current = 0;
    get key(): number {
        ++reads;
        if (this.current < 0) throw new Error("read");
        return this.current;
    }
}
function select(o: Counter) {
    console.log(${chain()}, reads);
    o.current = 7;
    console.log(${chain(true)}, reads);
    o.current = 16;
    console.log(${chain()}, reads);
    o.current = -1;
    try { console.log(${chain(true)}); } catch { console.log("failed", reads); }
}
select(new Counter());
`;
    const { cpp } = compileIrSource(source, { fileName: "selector.ts" });
    assert.equal(cpp.match(/const auto bbl_select_\d+ =/g)?.length, 1);
    assert.equal(cpp.match(/bbl_select_\d+\(\)/g)?.length, 4);
    return expectNodeOutput(t, "live-selector", cpp, source);
});

test("selector caches keep distinct property keys, local scope and mutations", (t) => {
    const chain = (obj: string) =>
        Array.from(
            { length: 17 },
            (_, i) => `${obj}.x === ${i} && ${obj}.y === 2 ? ${i} : `,
        ).join("") + "-1";
    const source = `
interface Pair { x: number; y: number; }
function choose(o: Pair) {
    console.log(${chain("o")});
    o.x = 11;
    console.log(${chain("o")});
    { const other = {x: 7, y: 2}; console.log(${chain("other")}); }
}
const a = {x:3, y:2};
const b = {id: 5, y:3, x:1};
${dynamically("a")}
${dynamically("b")}
const pairs: Pair[] = [a, b];
for (const each of pairs) choose(each);
console.log(a, b);`;
    const { cpp } = compileIrSource(source, { fileName: "selector-pairs.ts" });
    assert.equal(cpp.match(/const auto bbl_select_\d+ =/g)?.length, 1);
    assert.equal(cpp.match(/bbl_select_\d+\(\)/g)?.length, 2);
    assert.equal(cpp.match(/auto& bbl_read_\d+ = cache_/g)?.length, 2);
    return expectNodeOutput(t, "selector-pairs", cpp, source);
});

test("records of two layouts are read through one view", (t) => {
    const source = `
interface Named { name: string }
const a = { name: "box", size: 3 };
const b = { id: 7, name: "ball" };
function greet(n: Named): string { return "hi " + n.name; }
const all: Named[] = [a, b];
for (const n of all) console.log(greet(n));
console.log(a.size + b.id, all.length, all);
`;
    const { cpp } = compileIrSource(source, { fileName: "records.ts" });
    // The records are one struct, read by field though the list printed
    // is a dynamic value, which boxes them.
    assert.match(cpp, /l\d+_n->f\d+_name/);
    assert.match(cpp, /g\d+_a\.ref\("a"\)->f\d+_size/);
    return expectNodeOutput(t, "records", cpp, source);
});

test("arrays push, index, iterate and map", (t) => {
    const source = `
const xs: number[] = [3, 1, 4];
xs.push(1, 5);
let sum = 0;
for (let i = 0; i < xs.length; i++) sum += xs[i];
console.log(xs.length, sum);
const doubled = xs.map((x) => x * 2);
console.log(doubled.join("-"), xs.indexOf(4), xs.slice(1, 3));
const words: string[] = ["a", "b"];
words[2] = "c";
console.log(words, words.length, \`\${words[0]}\${sum}!\`);
`;
    const { cpp } = compileIrSource(source, { fileName: "arrays.ts" });
    return expectNodeOutput(t, "arrays", cpp, source);
});

test("named array properties survive growth but do not change length", (t) => {
    const source = `
const values: number[] = [];
const alias = values;
values[NaN] = 4;
values[-1] = 3;
values[1.5] = 2;
values[4294967295] = 6;
values[1] = 5;
console.log(values.length, Object.keys(alias).join(), JSON.stringify(values));
console.log(alias[NaN], alias[-1] * 2, values[1.5], values[4294967295]);
console.log(Object.hasOwn(values, NaN), NaN in alias, Object.entries(values).join());
const copied = Object.assign({}, values);
console.log(Object.keys(copied).join(), Object.values(copied).join());
for (const key in values) {
    console.log(key);
    delete alias[-1];
}
alias.length = 0;
console.log(values.length, Object.keys(values).join(), values[-1]);
Object.freeze(values);
try {
    values[NaN] = 8;
} catch {
    console.log("write");
}
try {
    delete alias[1.5];
} catch {
    console.log("delete");
}
console.log(values[NaN], alias[1.5], Object.isFrozen(values));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "array-properties.ts",
    });
    return expectNodeOutput(t, "array-properties", cpp, source);
});

test("calls through a local or callback retain unchecked results", (t) => {
    const source = `
function apply(fn: () => number) {
    return fn();
}
const data = new Float32Array([3, NaN]);
for (const i of [0, 1, 2, -1, 1.5]) {
    const read = () => data[i];
    const fn = i === 0 ? () => 4 : read;
    console.log(read(), typeof fn(), apply(read), apply(fn) === undefined);
}`;
    const { cpp } = compileIrSource(source, { fileName: "callback-result.ts" });
    return expectNodeOutput(t, "callback-result", cpp, source);
});

test("function returns track later unchecked writes to captured locals", (t) => {
    const source = `
function sample(values: Float32Array, i: number) {
    let current = 2;
    function read() { return current; }
    function forward() { return read(); }
    const before = forward();
    current = values[i];
    const after = forward();
    console.log(before, after, typeof after, read() ?? 4);
}
const values = new Float32Array([3, 5]);
for (const i of [0, 1, 2, -1, 0.5, NaN]) sample(values, i);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "captured-return.ts",
    });
    return expectNodeOutput(t, "captured-return", cpp, source);
});

test("mutually recursive returns keep unchecked values regardless of call order", (t) => {
    const source = `
function sample(values: Float32Array, i: number) {
    let current = 2;
    function left(n: number): number {
        if (n > 0) return right(n - 1);
        return current;
    }
    function right(n: number): number { return left(n); }
    const before = left(1);
    current = values[i];
    console.log(before, left(1), right(1), right(1) ?? 7);
}
const values = new Float32Array([3, 5]);
for (const i of [0, 1, 2, -1, 0.5, NaN]) sample(values, i);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "recursive-return.ts",
    });
    return expectNodeOutput(t, "recursive-return", cpp, source);
});

test("closures share captured locals", (t) => {
    const source = `
function counter(): () => number {
    let count = 0;
    return () => { count += 1; return count; };
}
const next = counter();
next();
next();
console.log(next());
const adders: ((x: number) => number)[] = [];
for (const k of [1, 2, 3]) adders.push((x) => x + k);
console.log(adders.map((f) => f(10)));
`;
    const { cpp } = compileIrSource(source, { fileName: "closures.ts" });
    return expectNodeOutput(t, "closures", cpp, source);
});

test("classes inherit fields and dispatch overridden methods", (t) => {
    const source = `
class Animal {
    name: string;
    constructor(name: string) { this.name = name; }
    speak(): string { return this.name + " makes a sound"; }
    describe(): string { return "[" + this.speak() + "]"; }
}
class Dog extends Animal {
    tricks: number;
    constructor(name: string, tricks: number) { super(name); this.tricks = tricks; }
    speak(): string { return this.name + " barks " + this.tricks; }
}
const pets: Animal[] = [new Animal("cat"), new Dog("rex", 2)];
for (const p of pets) console.log(p.describe());
console.log(pets[1] instanceof Dog, pets[0] instanceof Dog, pets[1]);
`;
    const { cpp } = compileIrSource(source, { fileName: "classes.ts" });
    return expectNodeOutput(t, "classes", cpp, source);
});

test("exceptions throw any value and run finally blocks", (t) => {
    const source = `
function check(n: number): number {
    if (n < 0) throw new Error("negative: " + n);
    return n * 2;
}
for (const v of [1, -2]) {
    try {
        console.log(check(v));
    } catch (e) {
        console.log("caught", (e as Error).message);
    } finally {
        console.log("done", v);
    }
}
try {
    throw "plain";
} catch (e) {
    console.log(typeof e, e);
}
check(-1);
`;
    const { cpp } = compileIrSource(source, { fileName: "exceptions.ts" });
    return expectNodeOutput(t, "exceptions", cpp, source, { uncaught: true });
});

test("loops break and continue, labeled or not, and switch falls through", (t) => {
    const source = `
let out = "";
outer: for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
        if (j === 2) continue;
        if (i === 2) continue outer;
        if (i === 3 && j === 1) break outer;
        out += \`\${i}\${j} \`;
    }
}
console.log(out);
let n = 0;
while (true) {
    n++;
    if (n > 5) break;
}
do {
    n--;
} while (n > 3);
switch (n) {
    case 1:
        console.log("one");
    case 3:
        console.log("three");
    case 4:
        console.log("four");
        break;
    default:
        console.log("other");
}
console.log(n);
`;
    const { cpp } = compileIrSource(source, { fileName: "loops.ts" });
    return expectNodeOutput(t, "loops", cpp, source);
});

test("an awaited first operand of a logical expression runs in the coroutine, before what tests it", () => {
    const source = (
        initializer: string,
    ) => `async function main(): Promise<void> {
    const pending: Promise<number[] | undefined> = Promise.resolve(undefined);
    const xs = ${initializer};
    console.log(xs.length);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("(await pending) ?? []"), {
        fileName: "await-logical.ts",
    });
    assert.match(
        cpp,
        /\b(\w+) = \(co_await bbl::ir::awaited\([^)]+\)\);\s*[\r\n]+\s*\[\[maybe_unused\]\] [^\n]* = \(!bbl::ir::is_nullish\(\1\) \? [^?:]*(?:::[^?:]*)*bbl::ir::read_native<bbl::js::Array<double>>\(\1, [^\n]*;\n/,
    );
    // An await past the first operand is hoisted into a coroutine branch rather than inside a lambda.
    const chained = compileIrSource(
        source(
            "(Math.random() > 2 ? undefined : [1]) ?? (await pending) ?? []",
        ),
        { fileName: "await-logical.ts" },
    ).cpp;
    assert.match(chained, /co_await bbl::ir::awaited\(/);
    assert.doesNotMatch(chained, /\[&\]\([^)]*\)[^{]*\{[^}]*co_await /);
});

test("private names stay out of keys and JSON, and check the objects they are read on", (t) => {
    const source = `
class Account {
    #balance = 0;
    static #count = 0;
    #log: string[] = [];
    constructor(readonly owner: string) {
        Account.#count++;
    }
    get #summary(): string {
        return this.owner + ":" + this.#balance;
    }
    set #amount(value: number) {
        this.#balance += value;
        this.#log.push("+" + value);
    }
    #describe(prefix: string): string {
        return prefix + this.#summary;
    }
    deposit(value: number): Account {
        this.#amount = value;
        return this;
    }
    describe(): string {
        return this.#describe("[") + " " + (this.#describe === this.#describe) + " " + this.#log.join("");
    }
    static count(): number {
        return Account.#count;
    }
    static owns(value: object): boolean {
        return #balance in value;
    }
    static peek(value: object): number {
        return (value as Account).#balance;
    }
}
const a = new Account("ann").deposit(5).deposit(7);
new Account("bob");
console.log(a.describe(), Account.count(), Account.owns(a), Account.owns({}));
console.log(Object.keys(a).join(","), JSON.stringify(a));
for (const key in a) console.log("key", key);
try {
    Account.peek({});
} catch (error) {
    console.log(error instanceof TypeError, (error as Error).message);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "private-names.ts" });
    return expectNodeOutput(t, "private-names", cpp, source);
});

test("indexes a string through its code units, appends to a string in place, views buffers natively, calls native closures directly and remembers key strings, as Node does", (t) => {
    const source = `
function count(text: string, mark: string): number {
    let found = 0;
    for (let i = 0; i < text.length; i++) if (text[i] === mark) found++;
    return found;
}
function letters(n: number): string {
    let s = "";
    for (let i = 0; i < n; i++) {
        s += String.fromCharCode(97 + i);
        s += i;
    }
    return s;
}
function sum(buffer: ArrayBuffer, offset: number, length: number): number {
    const bytes = new Uint8Array(buffer, offset, length);
    let total = new DataView(buffer).getUint16(0, true);
    for (let i = 0; i < bytes.length; i++) total += bytes[i]!;
    const view = new DataView(bytes.buffer, bytes.byteOffset + 1, 2);
    return total * 1000 + view.getUint8(0) * 10 + view.byteLength;
}
function floats(values: number[]): number {
    const typed = new Float32Array(values);
    return typed[1]!;
}
function firstByte(input: ArrayBuffer | Uint8Array): number {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    return bytes[0]! + bytes.length;
}
function key(x: number, z: number): string {
    return \`\${x},\${z}\`;
}
function visit(n: number, at: (i: number) => number): number {
    let total = 0;
    for (let i = 0; i < n; i++) total += at(i);
    return total;
}
function run(scale: number): number {
    const at = (i: number) => i * scale;
    return visit(4, at);
}
function grow(): number {
    const queue = new Int32Array(2);
    queue[0] = 7;
    queue[1] = 8;
    const bigger = new Int32Array(4);
    bigger.set(queue, 1);
    return bigger[1]! * 10 + bigger[2]!;
}
console.log(count("{a}{b}{é}", "{"), count("x".repeat(100) + "é{", "{"));
console.log(key(1, -2), key(1, -2), key(3, 4), run(2), grow(), letters(3), sum(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer, 2, 3));
const shared: number[] = [1, 2.5, 3];
console.log(JSON.stringify(shared), floats(shared));
const raw = new Uint8Array([9, 8, 7]);
console.log(raw.buffer.byteLength, firstByte(raw.buffer));
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "string-index.ts",
    });
    assert.match(cpp, /bbl::js::StringIndex \w+_units\(/);
    assert.match(cpp, /bbl::js::RecentStrings<2>/);
    assert.match(cpp, /struct env_\d+/);
    assert.match(cpp, /bbl::js::typed_array_set\(/);
    assert.match(cpp, /bbl::js::concat_append\(/);
    assert.match(cpp, /bbl::ir::native_typed_view<std::uint8_t>\(/);
    assert.match(cpp, /bbl::ir::native_data_view\([^;]*\.buffer\(\)/);
    // A dynamic typed array where native ones are: its native handle.
    assert.match(cpp, /bbl::ir::typed_array<std::uint8_t>\(/);
    assert.match(
        cpp,
        /bbl::ir::data_view_get<bbl::ir::DataViewLane::uint16>\([^;]*, 0\.0, true\)/,
    );
    // The HostObject slot its DataView reaches (platform:web-objects).
    return expectNodeOutput(t, "string-index", cpp, source, {
        flags: irRuntimeMacroFlags(manifest.features),
    });
});

test("holds a primitive that may be absent unboxed, as Node does", (t) => {
    const source = `
function find(values: number[], wanted: number): number | undefined {
    for (const value of values) if (value === wanted) return value;
    return undefined;
}
function label(name?: string): string {
    return name ?? "none";
}
function scale(factor: number | null): number {
    if (factor === null) return -1;
    return factor * 2;
}
let found: number | undefined = find([1, 2, 3], 2);
const missing = find([1, 2, 3], 9);
console.log(found, missing, found === 2, missing === undefined, missing ?? 7, typeof missing);
found = undefined;
console.log(found, found === undefined, !found, label(), label("x"), scale(null), scale(4));
let flag: boolean | undefined;
console.log(flag, flag ? "yes" : "no");
flag = false;
console.log(flag, flag === false, String(flag));
function lookups(): string {
    const ages = new Map<string, number>([["a", 1]]);
    const stack: number[] = [4];
    const a = ages.get("a");
    const b = ages.get("b");
    const top = stack.pop();
    const none = stack.pop();
    return \`\${a} \${b} \${top} \${none} \${b ?? 0}\`;
}
console.log(lookups());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "optional-primitives.ts",
    });
    assert.match(cpp, /std::optional<double>/);
    assert.match(cpp, /std::optional<std::string>/);
    return expectNodeOutput(t, "optional-primitives", cpp, source);
});

test("holds an array, a map, a typed array and a closure that may be absent natively, as Node does", (t) => {
    const source = `
function evens(limit: number): number[] | undefined {
    if (limit <= 0) return undefined;
    const values: number[] = [];
    for (let i = 0; i < limit; i += 2) values.push(i);
    return values;
}
function total(values?: number[]): number {
    if (!values) return -1;
    let sum = 0;
    for (const value of values) sum += value;
    return sum;
}
let cache: Map<string, number> | null = null;
function lookup(key: string): number {
    if (cache === null) {
        cache = new Map<string, number>();
        cache.set("a", 1);
    }
    return cache.get(key) ?? 0;
}
function currentCache(): Map<string, number> | null {
    return cache;
}
let bytes: Uint8Array | undefined;
function byteAt(index: number): number {
    bytes ??= new Uint8Array([5, 6, 7]);
    return bytes[index]!;
}
let onDone: ((value: number) => number) | undefined;
function finish(value: number): number {
    return onDone ? onDone(value) : -1;
}
const some = evens(7);
const none = evens(0);
console.log(total(some), total(none), some?.length, none?.length, none === undefined);
console.log(lookup("a"), lookup("b"), byteAt(1), finish(2));
const offset = 3;
onDone = (value) => value + offset;
console.log(finish(2), some?.[1], none?.[1]);
class Pipeline {
    stages: number[];
    onDone: ((value: number) => number) | undefined;
    total: number;
    scale: number;
    constructor(count: number) {
        this.stages = evens(count) ?? [];
        this.total = total(this.stages);
        this.scale = this.measure();
    }
    measure(): number {
        return this.stages.length * 2;
    }
    finish(): number {
        return this.onDone?.(this.total) ?? -1;
    }
}
const pipeline = new Pipeline(9);
console.log(pipeline.finish(), pipeline.stages.length, pipeline.scale, currentCache()?.get("z") ?? 5, cache?.get("a"));
pipeline.onDone = (value) => value * offset;
console.log(pipeline.finish());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "optional-natives.ts",
    });
    assert.match(cpp, /std::optional<bbl::js::Array<double>>/);
    assert.match(cpp, /std::optional<bbl::js::TypedArray</);
    assert.match(cpp, /std::optional<env_\d+> f\d+_onDone/);
    // Fields the constructor stores before code could read them, calling
    // a method that reads only the ones stored, are native.
    assert.match(cpp, /double f\d+_total\{\};/);
    assert.match(cpp, /double f\d+_scale\{\};/);
    return expectNodeOutput(t, "optional-natives", cpp, source);
});

test("a forwarded undefined struct selects the parameter default but null does not", (t) => {
    const source = `
interface Config { limit?: number }
function read(c: Config = { limit: 42 }) { return c.limit ?? -1; }
function send(c?: Config) { return read(c); }
function nullable(c: Config | null = { limit: 8 }) { return c === null ? -3 : c.limit; }
console.log(send(), send({limit: 0}), nullable(null), nullable());
`;
    const { cpp } = compileIrSource(source, { fileName: "forward-default.ts" });
    assert.match(cpp, /std::optional<bbl::js::Ref<native_\d+>>/);
    return expectNodeOutput(t, "forward-default", cpp, source);
});

test("holds literals of different keys in one native struct, a field absent where a literal lacks it, as Node does", (t) => {
    const source = `
interface Special {
    trigger: string;
    speed: number;
    key?: string;
    wait?: number;
}
const SPECIALS: Special[] = [
    { trigger: "push", speed: 2 },
    { trigger: "walk", speed: 4, key: "blue" },
    { trigger: "switch", speed: 8, wait: 3 },
];
function describe(special: Special): string {
    return \`\${special.trigger}:\${special.speed}:\${special.key ?? "none"}:\${special.wait ?? -1}\`;
}
for (const special of SPECIALS) console.log(describe(special), special.key === undefined);
type Shape = { kind: "circle"; radius: number } | { kind: "square"; side: number };
function area(shape: Shape): number {
    return shape.kind === "circle" ? shape.radius * shape.radius * 3 : shape.side * shape.side;
}
const shapes: Shape[] = [{ kind: "circle", radius: 2 }, { kind: "square", side: 3 }];
let sum = 0;
for (const shape of shapes) sum += area(shape);
console.log(sum);
interface Side {
    upper: string;
    lower: string;
    middle: string;
}
const sides: Side[] = [{ upper: "A", lower: "B", middle: "C" }];
for (const side of sides) {
    for (const slot of ["upper", "middle", "lower"] as const) if (side[slot] === "B") side[slot] = "Z";
    console.log(side.upper, side.middle, side.lower);
}
interface Opts {
    solid?: boolean;
    light?: number;
}
function def(name: string, opts: Opts = {}): string {
    return name + ":" + (opts.solid ?? true) + ":" + (opts.light ?? 0);
}
console.log(def("a"), def("b", { solid: false }), def("c", { light: 3 }));
const DELTAS: Record<"left" | "right", number[]> = { left: [-1, 0], right: [1, 2] };
function step(dir: "left" | "right"): number {
    const delta = DELTAS[dir];
    return delta[0]! * 10 + delta[1]!;
}
console.log(step("left"), step("right"));
const numbers = [5, 1, 4, 1, 3];
const sorted = numbers.slice().sort((a, b) => a - b);
console.log(sorted.join(","), numbers.join(","), sorted.length);
const byName = [
    { name: "b", n: 1 },
    { name: "a", n: 2 },
    { name: "b", n: 0 },
].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
console.log(byName.map((each) => each.name + each.n).join(","));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "literal-union.ts",
    });
    assert.match(cpp, /std::optional<std::string> f\d+_key\{\};/);
    assert.match(cpp, /std::optional<double> f\d+_radius\{\};/);
    // A defaulted parameter's literal is the struct of the literals given.
    assert.match(cpp, /std::optional<bbl::js::Ref<native_\d+>> l\d+_opts_in/);
    // A native array sorted in place by a comparator, stably.
    assert.match(cpp, /bbl::ir::native_sort\(/);
    // A struct read and written at a key its type names fields of.
    assert.match(cpp, /if \(\w+ == "upper"\) return \w+->f\d+_upper;/);
    assert.doesNotMatch(cpp, /make_object/);
    return expectNodeOutput(t, "literal-union", cpp, source);
});

test("holds tuples read at constant indices as native structs, as Node does", (t) => {
    const source = `
type Spec = [number, number, string | null, boolean?];
const specs: Spec[] = [
    [0, 10, "Look"],
    [1, 10, null, true],
    [2, 4, "Chase"],
];
const states: { frame: number; tics: number; action: string | null; bright: boolean }[] = [];
for (const [frame, tics, action, bright] of specs) states.push({ frame, tics, action, bright: bright ?? false });
console.log(states.map((each) => \`\${each.frame}:\${each.tics}:\${each.action}:\${each.bright}\`).join(" "));
type Pair = [string, number];
const pairs: Pair[] = [["a", 1], ["b", 2]];
for (const pair of pairs) {
    pair[1] = pair[1] * 10 + 1;
    console.log(pair[0], pair[1], pair.length);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "tuples.ts" });
    assert.match(cpp, /std::optional<std::string> f2_2\{\};/);
    assert.match(cpp, /std::optional<bool> f3_3\{\};/);
    assert.doesNotMatch(cpp, /make_array/);
    return expectNodeOutput(t, "tuples", cpp, source);
});

test("engine folding keeps record fields live across nested early returns", (t) => {
    const source = `interface Pair { x: number; y: number }
function pair(k: number): Pair {
    if (k === 1) return { x: 1, y: 0 };
    switch (k) {
        case 2: return { x: 0, y: 1 };
    }
    return { x: 0, y: 0 };
}
function classify(k: number) {
    const p = pair(k);
    const n = (p.x > 0 ? 1 : 0) + (p.y > 0 ? 1 : 0);
    if (n !== 1) return 0;
    return 7;
}
for (const k of [1, 2, 0]) console.log(classify(k));`;
    // Reach engine branch pruning without requiring a window or GPU.
    const { cpp, manifest } = compileIrSource(
        `import { lengthVec3 } from "babylon-lite";
lengthVec3({ x: 0, y: 0, z: 0 });
${source}`,
        { fileName: "early-returns.ts" },
    );
    assert.match(cpp, /if \(!\(\w+_n == 1\.0\)\)/);
    return expectNodeOutput(t, "early-returns", cpp, source, {
        flags: [
            ...irRuntimeMacroFlags(manifest.features),
            pinnedVec3HeaderFlag(),
        ],
    });
});

test("Object.assign keeps shared fields and callable targets live, as Node does", (t) => {
    const source = `
const first = { n: 1 };
const last = { n: 2 };
const target = { child: first };
const result = Object.assign(target, { child: last });
result.child.n += 3;
console.log(result === target, first.n, last.n, target.child.n);
const fn = Object.assign((x: number) => x + result.child.n, { child: last });
fn.child.n++;
console.log(fn(4), fn.child === last, target.child.n);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "assign-references.ts",
    });
    return expectNodeOutput(t, "assign-references", cpp, source);
});

test("spreads native arrays into array literals and pushes, as Node does", (t) => {
    const source = `
const base = [1, 2, 3];
const extra = [4, 5];
const joined = [0, ...base, ...extra, 6];
const copy = [...joined];
copy.push(...extra, 7);
copy.push(...copy);
console.log(joined.join(","), copy.join(","), copy.length, base.length);
type Vec3Tuple = readonly [number, number, number];
function scaledPoint(point: Vec3Tuple): [number, number, number] {
    return [-point[0] * 2, point[1] * 2, point[2] * 2];
}
const entries: { points: Vec3Tuple[] }[] = [{ points: [[1, 2, 3], [4, 5, 6]] }];
for (const entry of entries) {
    const scaled = entry.points.map(scaledPoint);
    console.log(scaled.length, scaled[1]![0], scaledPoint(entry.points[0]!)[2]);
}
function double(value: number): number {
    return value * 2;
}
console.log((JSON.parse("[1,2,3]") as number[]).map(double).join(","), [4, 5].map(double).join(","));
`;
    const { cpp } = compileIrSource(source, { fileName: "native-spread.ts" });
    assert.match(cpp, /bbl::js::array_append\(/);
    assert.doesNotMatch(cpp, /make_array/);
    return expectNodeOutput(t, "native-spread", cpp, source);
});

test("holds a struct that may be null or undefined as an optional reference, as Node does", (t) => {
    const source = `
interface Cached {
    width: number;
}
const walls = new Map<string, Cached | null>();
function getWall(name: string): Cached | null {
    const cached = walls.get(name);
    if (cached !== undefined) return cached;
    const result: Cached | null = name === "-" ? null : { width: name.length };
    walls.set(name, result);
    return result;
}
const first = getWall("ab");
const none = getWall("-");
const missing = walls.get("zz");
console.log(first?.width, none === null, getWall("ab")?.width, walls.size, missing === undefined, walls.get("-") === null, typeof missing);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-null-undefined.ts",
    });
    assert.match(cpp, /std::optional<bbl::js::Ref<native_\d+>>/);
    assert.doesNotMatch(cpp, /make_object/);
    return expectNodeOutput(t, "struct-null-undefined", cpp, source);
});

test("holds an array that may be null or undefined as an optional of an optional, as Node does", (t) => {
    const source = `
type V3 = [number, number, number];
interface Trace {
    normal: V3 | null;
    end?: V3;
}
function trace(hit: boolean): Trace {
    return hit ? { normal: [0, 1, 0], end: [1, 2, 3] } : { normal: null };
}
function pick(traces: Trace[], index: number): V3 | null | undefined {
    const found = traces[index];
    if (!found) return undefined;
    return found.normal;
}
const traces = [trace(true), trace(false)];
for (const index of [0, 1, 2]) {
    const normal = pick(traces, index);
    console.log(index, normal === null, normal === undefined, normal ? normal[1] : -1, traces[index]?.end?.[2] ?? -1, typeof normal);
}
`;
    const { cpp } = compileIrSource(source, {
        fileName: "array-null-undefined.ts",
    });
    assert.match(cpp, /std::optional<std::optional<bbl::js::Array<double>>>/);
    return expectNodeOutput(t, "array-null-undefined", cpp, source);
});

test("holds nested function declarations that call themselves or one hoisted after them in cells, as Node does", (t) => {
    const source = `
function run(limit: number): string {
    const seen: string[] = [];
    const visit = (f: (n: number) => void, n: number): void => f(n);
    function even(n: number): void { seen.push("e" + n); if (n > 0) visit(odd, n - 1); }
    function odd(n: number): void { seen.push("o" + n); if (n > 0) visit(even, n - 1); }
    function countDown(n: number): void { seen.push("c" + n); if (n > 0) visit(countDown, n - 1); }
    even(limit);
    countDown(limit);
    return seen.join(",");
}
console.log(run(3), run(4));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "hoisted-self-capture.ts",
    });
    for (const name of ["odd", "countDown"])
        assert.match(
            cpp,
            new RegExp(`auto l\\d+_${name} = bbl::js::make_ref<`),
        );
    return expectNodeOutput(t, "hoisted-self-capture", cpp, source);
});

test("awaits an async function's native result through its coroutine's promise, as Node does", async (t) => {
    const source = `
interface Assets { name: string; count: number; tags: string[] }
async function delay(): Promise<void> { await Promise.resolve(); }
async function loadAssets(name: string): Promise<Assets> {
    await delay();
    return { name, count: name.length, tags: [name, "x"] };
}
async function total(assets: Assets): Promise<number> {
    try {
        await delay();
        return assets.count * 2;
    } finally {
        console.log("finally", assets.name);
    }
}
async function label(n: number): Promise<string> { return "n=" + n; }
async function held(): Promise<number> { return 7; }
let ticks = 0;
function tick(): number { ticks += 1; return ticks; }
async function scaled(assets: Assets, factor: number): Promise<number> { return assets.count * factor; }
async function main(): Promise<void> {
    const assets = await loadAssets("rock");
    const doubled = await total(assets);
    const pending = held();
    const text = await label(doubled);
    const seven = await pending;
    const product = await scaled({ name: "s", count: tick(), tags: [] }, tick() + ticks);
    console.log(assets.name, assets.tags.join("+"), doubled, text, seven, product);
}
void main();
console.log("started");
`;
    const { cpp } = compileIrSource(source, {
        fileName: "awaited-native.ts",
    });
    assert.match(
        cpp,
        /bbl::js::Promise<bbl::js::Ref<native_\d+>> f\d+_loadAssets_async\(/,
    );
    assert.match(cpp, /bbl::js::Promise<double> f\d+_total_async\(/);
    assert.match(cpp, /bbl::js::Promise<std::string> f\d+_label_async\(/);
    assert.match(cpp, /bbl::js::Promise<double> f\d+_held_async\(/);
    // Arguments evaluated into temporaries first: the coroutine's promise.
    assert.match(cpp, /co_await \[&\]\(\) -> bbl::js::Promise<double> \{/);
    return expectNodeOutput(t, "awaited-native", cpp, source, {
        settled: true,
    });
});

test("holds sets of strings and numbers natively, iterated live, as Node does", (t) => {
    const source = `
const CODES = new Set(["KeyA", "ArrowLeft"]);
const keysDown = new Set<string>();
function anyDown(codes: Set<string>): boolean {
    for (const code of codes) if (keysDown.has(code)) return true;
    return false;
}
class Tracker {
    readonly seen = new Set<number>([2, 3]);
    mark(n: number): boolean {
        const had = this.seen.has(n);
        this.seen.add(n);
        return had;
    }
}
const tracker = new Tracker();
console.log(anyDown(CODES), tracker.mark(3), tracker.mark(5), tracker.seen.size);
keysDown.add("ArrowLeft").add("Space");
console.log(anyDown(CODES), keysDown.size, keysDown.delete("Space"), keysDown.delete("Space"));
const live = new Set<number>([1, 2, 3]);
const visited: number[] = [];
for (const n of live) {
    visited.push(n);
    if (n === 1) { live.delete(2); live.add(4); }
}
console.log(visited.join(","), live.size);
keysDown.clear();
console.log(anyDown(CODES), keysDown.size);
const listed: string[] = [...CODES, "Space"];
const mixed = [...live, "end"];
console.log(listed.join("|"), mixed.length, typeof mixed[0]);
`;
    const { cpp } = compileIrSource(source, { fileName: "native-sets.ts" });
    assert.match(cpp, /bbl::js::Set<std::string>/);
    assert.match(cpp, /bbl::js::Set<double>/);
    assert.doesNotMatch(cpp, /"has"|"add"|"delete"/);
    return expectNodeOutput(t, "native-sets", cpp, source);
});

test("a Map keeps record and array key identity across calls, as Node does", (t) => {
    const source = `
interface Item { id: number }
const items = new Map<Item, number>();
function store(item: Item) { items.set(item, 5); }
function inspect(item: Item) {
    console.log(items.has(item), items.get(item), items.delete(item), items.has(item));
}
const key = { id: 1 };
store(key);
inspect({ id: 1 });
key.id++;
inspect(key);
const arrays = new Map<number[], number>();
const list = [1];
arrays.set(list, 8);
list.push(2);
console.log(arrays.get([1, 2]), arrays.get(list), arrays.delete(list));
`;
    const { cpp } = compileIrSource(source, { fileName: "object-keys.ts" });
    return expectNodeOutput(t, "object-keys", cpp, source);
});

test("iterates a native map's entries as key and value copies, and its keys and values, live, as Node does", (t) => {
    const source = `
interface Batch { readonly name: string; count: number }
const batches = new Map<string, Batch>();
function add(name: string): void {
    const found = batches.get(name);
    if (found) found.count++;
    else batches.set(name, { name, count: 1 });
}
for (const name of ["wall", "floor", "wall", "sky"]) add(name);
const lines: string[] = [];
for (const [key, batch] of batches) {
    batches.set(key, { name: key, count: batch.count * 10 });
    if (key === "wall") batches.set("late", { name: "late", count: 7 });
    lines.push(key + "=" + batch.count);
}
console.log(lines.join(","), batches.get("wall")!.count, batches.size);
const counts: number[] = [];
for (const batch of batches.values()) counts.push(batch.count);
const names: string[] = [];
for (const name of batches.keys()) names.push(name);
console.log(counts.join(","), names.join(","));
const scores = new Map<number, number>();
scores.set(3, 30);
scores.set(1, 10);
let total = 0;
for (const [id, score] of scores) {
    if (id === 3) scores.delete(1);
    total += id * score;
}
console.log(total, scores.size);
`;
    const { cpp } = compileIrSource(source, { fileName: "map-entries.ts" });
    assert.match(cpp, /bbl::js::Map<std::string, bbl::js::Ref<native_\d+>>/);
    assert.match(cpp, /std::pair<std::string, bbl::js::Ref<native_\d+>>/);
    assert.doesNotMatch(cpp, /bbl::ir::(map_get|map_set|iterate)\(/);
    return expectNodeOutput(t, "map-entries", cpp, source);
});

test("tests a logical over a native object and its typed array as a truth value, keeping both native, as Node does", (t) => {
    const source = `
interface Mip { readonly name: string; readonly indices: Uint8Array | null }
const mips: Mip[] = [];
for (const name of ["wall", "sky1", "sky2"])
    mips.push({ name, indices: name === "sky1" ? null : new Uint8Array([1, 2, name.length]) });
const sky = mips.findIndex((m) => m && m.name.startsWith("sky") && m.indices);
let total = 0;
for (const m of mips) {
    if (m && m.indices && m.indices.length > 2) total += m.indices[2]!;
    if (!(m.indices || m.name)) total = -1;
}
console.log(sky, total, mips.some((m) => m.indices && m.indices[0] === 1));
`;
    const { cpp } = compileIrSource(source, { fileName: "tested-logicals.ts" });
    assert.match(cpp, /bbl::js::TypedArray<std::uint8_t>/);
    assert.match(cpp, /bbl::js::Ref<native_\d+>/);
    return expectNodeOutput(t, "tested-logicals", cpp, source);
});

test("takes a native container parameter its function only reads by reference, as Node does", (t) => {
    const source = `
function sum(values: number[]): number {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += values[i]!;
    for (const v of values) total += v;
    return total;
}
function fill(values: number[]): void {
    values[0] = 7;
    values.push(sum(values));
}
function marked(marks: Uint32Array | undefined, seen: Set<number> | null, at: number): boolean {
    return marks ? marks[at] === 7 : seen !== null && seen.has(at);
}
const xs = [1, 2, 3];
fill(xs);
console.log(sum(xs), xs.join(","));
const marks = new Uint32Array([0, 7]), seen = new Set([0]);
console.log(marked(marks, null, 1), marked(undefined, seen, 1), marked(undefined, null, 0));
`;
    const { cpp } = compileIrSource(source, { fileName: "read-only-array.ts" });
    assert.match(
        cpp,
        /f\d+_sum\(\[\[maybe_unused\]\] const bbl::js::Array<double>& /,
    );
    assert.match(
        cpp,
        /f\d+_marked\(\[\[maybe_unused\]\] const std::optional<bbl::js::TypedArray<std::uint32_t>>& \w+, \[\[maybe_unused\]\] const std::optional<bbl::js::Set<double>>& /,
    );
    assert.match(
        cpp,
        /f\d+_fill\(\[\[maybe_unused\]\] bbl::js::Array<double> /,
    );
    return expectNodeOutput(t, "read-only-array", cpp, source);
});

test("holds an empty literal its type keys by strings as a native dictionary, as Node does", (t) => {
    const source = `
type Entity = Record<string, string>;
function parse(text: string): Entity[] {
    const entities: Entity[] = [];
    for (const line of text.split(";")) {
        const entity: Entity = {};
        for (const pair of line.split(",")) {
            const [key, value] = pair.split("=");
            if (key) entity[key] = value ?? "";
        }
        entities.push(entity);
    }
    return entities;
}
const entities = parse("classname=light,2=two,origin=0 0 1,1=one;classname=door");
const first = entities[0]!;
const keys: string[] = [];
for (const key in first) keys.push(key);
console.log(keys.join("|"), first.classname, first["origin"], first.missing === undefined);
console.log("origin" in first, "toString" in first, "speed" in first, delete first.origin, "origin" in first);
first.speed = "10";
const counts: { [name: string]: number } = {};
for (const entity of entities) {
    const name = entity.classname!;
    counts[name] = (name in counts ? counts[name]! : 0) + 1;
}
console.log(counts.light, counts.door, first.speed);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-dictionaries.ts",
    });
    assert.match(cpp, /bbl::js::Dictionary<std::string, std::string>/);
    assert.match(cpp, /bbl::js::Dictionary<std::string, double>/);
    return expectNodeOutput(t, "native-dictionaries", cpp, source);
});

test("in distinguishes absent keys from stored undefined across merged literal layouts", (t) => {
    const source = `
const entries = { a: { text: "ready" }, b: { code: 2 } } as const;
function label(key: keyof typeof entries): string | null {
    const row = entries[key];
    return "text" in row ? row.text : null;
}
console.log(label("a"), label("b"));
const slots: { name?: string | undefined }[] = [{}];
console.log("name" in slots[0]!);
slots[0]!.name = undefined;
console.log("name" in slots[0]!);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "literal-presence.ts",
    });
    return expectNodeOutput(t, "literal-presence", cpp, source);
});

test("holds a property its type declares, which a store adds after the literal is made, in the literal's struct, as Node does", async (t) => {
    const source = `
interface Match {
    name: string;
    count: number;
    preparedKey?: string | null;
    weight?: number;
}
const matches: Match[] = [];
for (const name of ["a", "b"]) matches.push({ name, count: name.length });
function describe(match: Match): string {
    return \`\${match.name}:\${match.preparedKey === undefined ? "none" : String(match.preparedKey)}:\${match.weight ?? -1}\`;
}
console.log(matches.map(describe).join(" "));
matches[0]!.preparedKey = "key-a";
matches[1]!.preparedKey = null;
matches[1]!.weight = 2;
console.log(matches.map(describe).join(" "));
matches[0]!.preparedKey = undefined;
console.log(matches.map(describe).join(" "), matches[1]!.weight! + matches[0]!.count);
const SOURCES = [{ key: "road", size: 2 }, { key: "curve", size: 3 }] as const;
const sizes = {} as Record<(typeof SOURCES)[number]["key"], number>;
for (const source of SOURCES) sizes[source.key] = source.size;
console.log(sizes.road * 10 + sizes.curve);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "added-properties.ts",
    });
    assert.doesNotMatch(cpp, /bbl::ir::make_object/);
    // Its keys read: each literal keeps its own, those Node lists.
    const keyed = `${source}console.log(Object.keys(matches[0]!).join(","), Object.keys(matches[1]!).join(","));\n`;
    const listed = compileIrSource(keyed, { fileName: "added-keys.ts" }).cpp;
    assert.doesNotMatch(listed, /bbl::ir::make_object/);
    assert.match(listed, /bbl::ir::add_key\(/);
    await expectNodeOutput(t, "added-properties", cpp, source);
    return expectNodeOutput(t, "added-keys", listed, keyed);
});

test("copies a native struct's fields into a literal spreading it, skipping the fields its literals lack, and lists a struct's or dictionary's values, as Node does", async (t) => {
    const source = `
interface Vec3 { x: number; y: number; z: number }
interface Frame { dir: Vec3; up: Vec3 }
function frameAt(t: number): Frame {
    return { dir: { x: t, y: 0, z: 1 }, up: { x: 0, y: 1, z: t } };
}
const frame = frameAt(2);
const state = { velocity: 0, direction: { ...frame.dir }, up: { ...frame.up, z: 5 } };
state.direction.x += 1;
const merged = { x: -1, ...frame.up, y: 9 };
console.log(frame.dir.x, state.direction.x, state.up.z, frame.up.z, merged.x, merged.y, merged.z);
const sizes = { 2: 20, small: 1, 1: 10, large: 3 };
let total = 0;
for (const size of Object.values(sizes)) total = total * 10 + size;
const named: Record<string, number> = {};
named.b = 2;
named["10"] = 7;
named.a = 1;
console.log(total, Object.values(named).join(","));
interface Info { id: string; radius: number; height: number; flags: number; sound?: string }
function mob(p: Partial<Info> & { id: string }): Info {
    return { radius: 20, height: 56, flags: 0, ...p };
}
const infos = [mob({ id: "a", radius: 16 }), mob({ id: "b", flags: 3, sound: "s" }), mob({ id: "c" })];
for (const info of infos) console.log(info.id, info.radius, info.height, info.flags, info.sound ?? "-");
`;
    const { cpp } = compileIrSource(source, { fileName: "struct-spreads.ts" });
    assert.doesNotMatch(cpp, /bbl::ir::define_spread|bbl::ir::make_object/);
    assert.match(cpp, /bbl::ir::record_values/);
    // A field a spread copies holds its object's field's kind.
    assert.match(cpp, /double f\d+_radius\{\}/);
    // A spread source given undefined keeps its keys: that field is set.
    const undefinedStored = `${source}const reset = mob({ id: "d", radius: undefined });\nconsole.log(reset.radius === undefined, reset.height);\n`;
    const keyed = compileIrSource(undefinedStored, {
        fileName: "struct-spreads-undefined.ts",
    }).cpp;
    assert.doesNotMatch(keyed, /bbl::ir::define_spread|bbl::ir::make_object/);
    assert.match(keyed, /keys_->find\("radius"\)/);
    await expectNodeOutput(t, "struct-spreads", cpp, source);
    return expectNodeOutput(
        t,
        "struct-spreads-undefined",
        keyed,
        undefinedStored,
    );
});

test("spreads a native number array into Math.min and Math.max, and a native array into splice, as Node does", (t) => {
    const source = `
interface Cell { gx: number; gz: number }
function center(loop: readonly Cell[]): number {
    const xs = loop.map((c) => c.gx);
    return (Math.min(...xs) + Math.max(...xs)) / 2;
}
const none: number[] = [];
console.log(center([{ gx: 3, gz: 0 }, { gx: -1, gz: 0 }, { gx: 7, gz: 0 }]), Math.min(...none), Math.max(...none), Object.is(Math.max(...[-0, 0]), 0), Object.is(Math.min(...[0, -0]), -0));
const records = [1, 2, 3, 4, 5];
const removed = [2, 4];
const taken = records.splice(0, records.length, ...records.filter((record) => !removed.includes(record)));
console.log(records.join(","), taken.length);
`;
    const { cpp } = compileIrSource(source, { fileName: "array-spreads.ts" });
    assert.match(cpp, /bbl::ir::native_extremum/);
    assert.match(cpp, /bbl::ir::native_splice_spread/);
    return expectNodeOutput(t, "array-spreads", cpp, source);
});

test("awaits a static async method's native result, its class read only as the receiver of its static calls, as Node does", async (t) => {
    const source = `
class Hud {
    readonly palette: Uint8Array;
    private constructor(palette: Uint8Array) { this.palette = palette; }
    static async create(palette: Uint8Array): Promise<Hud> {
        await Promise.resolve();
        return new Hud(palette);
    }
    total(): number { let sum = 0; for (let i = 0; i < this.palette.length; i++) sum += this.palette[i]!; return sum; }
}
async function main(): Promise<void> {
    const hud = await Hud.create(new Uint8Array([1, 2, 3]));
    console.log(hud.total());
}
void main();
`;
    const { cpp } = compileIrSource(source, {
        fileName: "static-async.ts",
    });
    assert.match(
        cpp,
        /bbl::js::Promise<bbl::js::Ref<native_\d+>> f\d+_Hud_create_async\(/,
    );
    return expectNodeOutput(t, "static-async", cpp, source, { settled: true });
});

test("runs an async method's coroutine on its own copy of its receiver, which outlives the call's argument, as Node does", async (t) => {
    const source = `
class Counter {
    count = 0;
    async bump(): Promise<void> {
        await Promise.resolve();
        this.count += 1;
        console.log(this.count);
    }
}
void new Counter().bump();
`;
    const { cpp } = compileIrSource(source, { fileName: "async-receiver.ts" });
    assert.match(
        cpp,
        /f\d+_Counter_bump_async\(\[\[maybe_unused\]\] bbl::js::Ref<native_\d+> self\)/,
    );
    return expectNodeOutput(t, "async-receiver", cpp, source, {
        settled: true,
    });
});

test("typed arrays distinguish canonical numeric names from ordinary properties", (t) => {
    const source = `
"use strict";
const data = new Uint8Array([5, 6]);
const obj = data as Uint8Array & Record<string, number>;
const names = ["01", "1.0", "1e0", "undefined", "3", "-0", "0", "1", "1.5",
    "-1", "NaN", "Infinity", "-Infinity", "1e+21", "1e-7", "4294967295", "9007199254740991"];
for (const key of names) {
    console.log(key, obj[key] = 257, obj[key], key in obj, Object.hasOwn(obj, key));
}
console.log(Object.keys(data).join(), JSON.stringify(data));
for (const key of ["0", "1", "-0", "01", "-1", "1.5"]) {
    try { console.log(delete obj[key]); } catch { console.log("delete", key); }
    let order = "";
    try {
        Object.defineProperty(data, key, {
            get enumerable() { order += "e"; return true; },
            get configurable() { order += "c"; return true; },
            get value() { order += "v"; return 260; },
            get writable() { order += "w"; return true; },
        });
        console.log(key, order, obj[key]);
    } catch { console.log("define", key, order); }
}
try { Object.defineProperty(data, "0", { writable: false }); }
catch { console.log("readonly"); }
try { Object.defineProperty(data, "1", { get() { return 7; } }); }
catch { console.log("accessor"); }
const mixed: Record<string, unknown> = obj;
try { mixed["NaN"] = 4n; } catch { console.log("coerced"); }
console.log(data[-0], data[1], Object.keys(data).join());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "typed-properties.ts",
    });
    return expectNodeOutput(t, "typed-properties", cpp, source);
});

test("named descriptors retain flags and accessor halves across redefinition", (t) => {
    const source = `
function check(target: object) {
    const obj = target as Record<string, number>;
    Object.defineProperty(obj, "01", { value: 7 });
    try { obj["01"] = 3; } catch { console.log("write"); }
    try { delete obj["01"]; } catch { console.log("delete"); }
    try { Object.defineProperty(obj, "01", { value: 8 }); } catch { console.log("redefine"); }
    let x = 2;
    Object.defineProperty(obj, "prop", { get() { return x; }, configurable: true, enumerable: true });
    Object.defineProperty(obj, "prop", { set(n: number) { x = n; } });
    obj["prop"] = 9;
    console.log(obj["01"], x, obj["prop"], Object.keys(obj).join());
    Object.defineProperty(obj, "prop", { value: NaN, configurable: false });
    Object.defineProperty(obj, "prop", { value: NaN });
    try { Object.defineProperty(obj, "prop", { value: 0 }); } catch { console.log("locked"); }
    try {
        Object.defineProperties(obj, {
            a: { value: 1 }, b: { get value() { throw new Error("stop"); } }
        });
    } catch { console.log(Object.hasOwn(obj, "a")); }
    try { Object.defineProperties(obj, null); } catch { console.log("invalid descriptors"); }
}
check({});
check(new Uint8Array([5, 6]));
check([1, 2]);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "named-descriptors.ts",
    });
    return expectNodeOutput(t, "named-descriptors", cpp, source);
});

test("enumeration snapshots names but reads live properties after a getter or setter runs", (t) => {
    const source = `
function source() {
    const obj: Record<string, number> = {};
    Object.defineProperty(obj, "first", { enumerable: true, get() {
        delete obj["second"];
        obj["last"] = 22;
        obj["after"] = 4;
        return 7;
    }});
    obj["second"] = 2;
    obj["last"] = 3;
    return obj;
}
console.log(JSON.stringify({ ...source() }), JSON.stringify(source()));
console.log(Object.entries(source()).join(), Object.values(source()).join());
console.log(Object.keys(Object.assign({}, source())).join(), JSON.stringify(structuredClone(source())));
const values = [7, 8, 9];
const target = {};
Object.defineProperty(target, "0", { set(n: number) { values[1] = n; values.push(10); } });
console.log(JSON.stringify(Object.assign(target, values)));
`;
    const { cpp } = compileIrSource(source, { fileName: "live-properties.ts" });
    return expectNodeOutput(t, "live-properties", cpp, source);
});

test("structured clones keep view ranges, aliases and internal backing buffers", (t) => {
    const source = `
const base = new Float32Array([1, 3, 5, 7]);
const buffer = base.buffer;
Object.defineProperty(base, "buffer", { value: new ArrayBuffer(1) });
const part = base.subarray(1, 3);
const seen = new Map<Float32Array, string>([[part, "part"]]);
const copy = structuredClone({ part, base, again: part, buffer, seen });
copy.part[0] = 9;
console.log(part.buffer === buffer, copy.part === copy.again, copy.buffer !== buffer);
console.log(copy.buffer === copy.base.buffer, copy.part.buffer === copy.buffer);
console.log(copy.part.byteOffset, copy.part.length, copy.buffer.byteLength, base[1], copy.base[1]);
console.log(copy.seen.get(copy.part), copy.seen.has(part));
`;
    const { cpp } = compileIrSource(source, { fileName: "clone-views.ts" });
    return expectNodeOutput(t, "clone-views", cpp, source);
});

test("cloned DataViews share the cloned bytes, not the sender's", (t) => {
    const source = `
const bytes = new ArrayBuffer(16);
const a = new Uint8Array(bytes, 2, 4);
const b = new DataView(bytes, 1, 8);
a[0] = 63;
const clone = structuredClone({ bytes, a, b, same: b });
console.log(clone.b.buffer === clone.bytes, clone.b === clone.same, clone.b.byteOffset, clone.b.byteLength);
clone.b.setUint8(1, 17);
console.log(b.getUint8(1), clone.a[0], a[0]);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "clone-data-view.ts",
    });
    return expectNodeOutput(t, "clone-data-view", cpp, source, {
        flags: irRuntimeMacroFlags(manifest.features),
    });
});

test("a non-isolated realm has no shared buffer constructor", (t) => {
    const source = `
let calls = 0;
function size() { calls++; return 8; }
console.log(typeof SharedArrayBuffer, typeof globalThis.SharedArrayBuffer);
if (typeof SharedArrayBuffer === "undefined")
    console.log(new ArrayBuffer(4).byteLength);
try { console.log(new SharedArrayBuffer(size()).byteLength); }
catch (error) { console.log((error as Error).name, calls); }
try { console.log(new globalThis.SharedArrayBuffer(size()).byteLength); }
catch (error) { console.log((error as Error).name, calls); }
try { const ctor = SharedArrayBuffer; console.log(typeof ctor); }
catch (error) { console.log((error as Error).name); }
function local() {
    class SharedArrayBuffer { constructor(readonly size: number) {} }
    return new SharedArrayBuffer(size()).size;
}
console.log(local(), calls);
function shadow(SharedArrayBuffer: typeof ArrayBuffer) {
    return new SharedArrayBuffer(17).byteLength;
}
const ctor = globalThis.SharedArrayBuffer ?? ArrayBuffer;
const ordinary = new ctor(8);
console.log("SharedArrayBuffer" in globalThis, globalThis.SharedArrayBuffer?.name);
console.log(crossOriginIsolated, typeof Atomics, shadow(ArrayBuffer), ordinary.byteLength);
const view = new Int32Array(ordinary);
console.log(Atomics.store(view, 1, 7), Atomics.load(view, 1));
try { console.log(ordinary instanceof SharedArrayBuffer); }
catch (error) { console.log((error as Error).name); }
try { console.log(ordinary instanceof globalThis.SharedArrayBuffer); }
catch (error) { console.log((error as Error).name); }
`;
    const { cpp } = compileIrSource(source, { fileName: "non-isolated.ts" });
    return expectNodeOutput(
        t,
        "non-isolated",
        cpp,
        "delete globalThis.SharedArrayBuffer; globalThis.crossOriginIsolated = false;\n" +
            source,
    );
});

test("structuredClone transfers backing buffers once after successful serialization", (t) => {
    const source = `
const bytes = new ArrayBuffer(16);
const a = new Uint8Array(bytes, 2, 4);
const b = new DataView(bytes, 1, 8);
a[0] = 63;
const item = {
    get value() { console.log("read"); return bytes.byteLength; },
    bytes, a, b, same: b,
};
try { structuredClone(item, {transfer:[bytes, bytes]}); }
catch (error) { console.log((error as Error).name, bytes.byteLength); }
try { structuredClone({ item, bad: () => 0 }, {transfer:[bytes]}); }
catch (error) { console.log((error as Error).name, bytes.byteLength); }
const copy = structuredClone(item, {transfer:[bytes]});
console.log(copy.b === copy.same, copy.b.buffer === copy.bytes, copy.a.buffer === copy.bytes);
console.log(copy.value, copy.b.getUint8(1), bytes.byteLength, a.length, a.byteOffset);
try { structuredClone(bytes); } catch (error) { console.log((error as Error).name); }
try { structuredClone(bytes, {transfer:[bytes]}); } catch (error) { console.log((error as Error).name); }
try { console.log(b.byteLength); } catch (error) { console.log((error as Error).name); }
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "clone-transfer.ts",
    });
    return expectNodeOutput(t, "clone-transfer", cpp, source, {
        flags: irRuntimeMacroFlags(manifest.features),
    });
});

test("structuredClone reads the original array keys even if a nested getter changes the source", (t) => {
    const source = `
const list: Array<number | { readonly value: number }> = [];
list.push({ get value() {
    list.length = 1;
    list.push(6, 7, 8);
    Object.defineProperty(list, "first", { enumerable: false });
    Object.defineProperty(list, "late", { enumerable: true, value: 9 });
    return 3;
}});
list[2] = 4;
Object.defineProperty(list, "first", { enumerable: true, configurable: true, value: 5 });
const copy = structuredClone(list);
console.log(Object.keys(copy).join(), copy.length, copy[1], copy[2]);
`;
    const { cpp } = compileIrSource(source, { fileName: "clone-array.ts" });
    return expectNodeOutput(t, "clone-array", cpp, source);
});

test("structuredClone snapshots map entries before reentrant key and value getters", (t) => {
    const source = `
let log = "";
const m = new Map<{readonly x:number}, {readonly x:number}>();
m.set({get x(){log += "k"; m.clear(); return 1;}}, {get x(){log += "v"; return 2;}});
m.set({x:3},{x:4});
const s = new Set<number|{readonly x:number}>();
s.add({get x() { s.clear(); s.add(5); return 1; }});
s.add(3);
const copy = structuredClone({ m, s, big: 123456789012345678901234567890n });
console.log(copy.m.size, log, m.size, copy.s.has(3), copy.s.has(5), s.size);
console.log(copy.big === 123456789012345678901234567890n);
`;
    const { cpp } = compileIrSource(source, { fileName: "clone-entries.ts" });
    return expectNodeOutput(t, "clone-entries", cpp, source);
});

test("truth tests read dynamic slots in place and run an accessor only once", (t) => {
    const source = `
const item = { enabled: true };
${dynamically("item")}
const flags = [true, false];
const held: { flags: boolean[] } = { flags };
${dynamically("held")}
let reads = 0;
const other = { get enabled() { return ++reads === 1; } };
function active(v: { enabled: boolean }) { return !v.enabled ? 0 : 1; }
if (item.enabled && held.flags[0]) console.log(active(item), active(other), active(other), reads);
`;
    const { cpp } = compileIrSource(source, { fileName: "truth-reads.ts" });
    assert.match(cpp, /bbl::ir::truthy\(bbl::ir::get_in\(/);
    assert.match(
        cpp,
        /bbl::ir::truthy_optional\(bbl::ir::native_element_optional\(/,
    );
    return expectNodeOutput(t, "truth-reads", cpp, source);
});

test("checked reads take their values before a later argument mutates the receiver", (t) => {
    const source = `
const item = { label: "first", count: 7 };
const list = ["before"];
const numbers = new Float32Array([3, -0]);
if (Math.random() > 2) Object.freeze(item);
console.log(JSON.stringify(item), JSON.stringify(list), JSON.stringify(numbers));
function change() {
    item.label = "second";
    item.count = 9;
    list[0] = "after";
    for (let i = 0; i < 128; i++) list.push("x");
    numbers[1] = 4;
    return list.length;
}
function show(label: string, count: number, entry: string, n: number, size: number) {
    console.log(label, count, entry, 1 / n, size);
}
show(item.label!, item.count!, list[0]!, numbers[1]!, change());
console.log(item.label, item.count, list[0], numbers[1]);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "read-before-write.ts",
    });
    assert.match(cpp, /bbl::ir::field_in\(/);
    assert.match(cpp, /bbl::ir::field_number_checked\(/);
    assert.equal(cpp.match(/bbl::ir::native_element_present\(/g)?.length, 2);
    return expectNodeOutput(t, "read-before-write", cpp, source);
});

test("optional reads observe a getter installed after warming a property cache", (t) => {
    const source = `
const obj: { label?: string; n?: number } = { label: "before", n: 7 };
console.log(JSON.stringify(obj));
function use() {
    const label = obj.label;
    const value = obj.n;
    console.log(label, value, 1 / value!);
}
use();
use();
let calls = 0;
Object.defineProperty(obj, "n", {
    get() { calls++; obj.label = "after"; return -0; },
});
use();
use();
console.log(calls);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "getter-after-cache.ts",
    });
    assert.match(cpp, /unbox_optional<double>\(bbl::ir::get_in\(/);
    return expectNodeOutput(t, "getter-after-cache", cpp, source);
});

test("an invalid unbox of a native element is not a catchable bounds error", (t) => {
    const source = `
const values = new Float32Array([1, 2]);
function read(i: number) {
    try {
        const value = values[i]!;
        console.log(value);
    } catch {
        console.log("caught");
    }
}
read(-1);
`;
    const { cpp } = compileIrSource(source, { fileName: "strict-element.ts" });
    assert.match(cpp, /bbl::ir::native_element_present\(/);
    return t.test(
        "the representation failure propagates",
        { skip: !native },
        () => {
            assert.throws(
                () =>
                    runGeneratedProgram(
                        native!,
                        "ir-emit/strict-element",
                        cpp,
                        {
                            flags: OBSERVE_CONSOLE_FLAGS,
                        },
                    ),
                /Uncaught application error: .*an absent value is used as present/,
            );
        },
    );
});

test("numeric reads guard the declared typed array against a replaced receiver", (t) => {
    const source = `
function sample(a: Float32Array, i: number) {
    const pair = a[i++] * 3 + a[i] * 2;
    console.log(pair, i, a[i] === undefined);
}
const box = { values: new Float32Array([3, 5, 7]) };
${dynamically("box")}
console.log(JSON.stringify(box.values));
for (const i of [0, 1]) sample(box.values, i);
Object.assign(box, { values: new Uint16Array([257, 513]) });
sample(box.values, 0);
Object.assign(box, { values: [9, 11] });
sample(box.values, 0);
`;
    const { cpp } = compileIrSource(source, { fileName: "typed-number.ts" });
    assert.match(cpp, /bbl::ir::element_number<float>\(/);
    return expectNodeOutput(t, "typed-number", cpp, source);
});

test("checked typed reads and numeric writes guard the live array kind", (t) => {
    const source = `
function update(a: Float32Array, i: number): number {
    a[i] = a[i]! + 0.75;
    return a[i]!;
}
const box = { values: new Float32Array([3, 5]) };
${dynamically("box")}
console.log(JSON.stringify(box.values), update(box.values, 1));
Object.assign(box, { values: new Uint16Array([257, 513]) });
console.log(update(box.values, 0), box.values[0]);
Object.assign(box, { values: [9, 11] });
console.log(update(box.values, 1), box.values[1]);
`;
    const { cpp } = compileIrSource(source, { fileName: "typed-access.ts" });
    // Each typed array the place may hold is read natively, another object
    // by its number at run time.
    assert.match(
        cpp,
        /get_if<bbl::js::TypedArray<float>>\(\)\) return static_cast<double>\(bbl::js::array_index_checked\(/,
    );
    assert.match(cpp, /return bbl::ir::element_number<float>\(/);
    assert.match(cpp, /bbl::ir::set_element<float>\(/);
    return expectNodeOutput(t, "typed-access", cpp, source);
});

test("typed-array IR preserves constructor identity, union sources and in-place reversal", async (t) => {
    const programs = irCorpusPrograms();
    for (const name of [
        "uint8-clamped-arrays-clamp-and-round-half-to-even",
        "typed-array-set-and-constructor-sources",
        "typed-array-spreads-and-reverse",
    ]) {
        const program = programs.find((entry) => entry.name === name);
        assert.ok(program, name);
        const { cpp } = compileIrSource(program.source, {
            fileName: `${name}.ts`,
        });
        await expectNodeOutput(t, name, cpp, program.source);
    }
});

test("typed-array set reads native sources, a stringified destination held natively", (t) => {
    const source = `
function copy(dst: Float32Array, src: Float32Array) { dst.set(src, 1); }
const out = new Float32Array(7);
console.log(JSON.stringify(out));
const input = new Float32Array([0, 1.5, 2]);
const part = input.subarray(1);
part.fill(1.5, -2, Infinity);
copy(out, part);
const words = new Uint16Array([513, 257]);
const reversed = words.reverse();
out.set(reversed, 3);
const tail: number[] = [7, 8];
out.set(tail, 5);
input[1] = 9;
console.log(out.join(), input[1], reversed === words, words[0]);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "typed-set-source.ts",
    });
    assert.match(
        cpp,
        /bbl::js::TypedArray<float> \w+_dst, .*bbl::js::TypedArray<float> \w+_src/,
    );
    assert.match(cpp, /bbl::js::typed_array_subarray\(/);
    assert.match(cpp, /bbl::ir::native_typed_fill\(/);
    assert.match(cpp, /bbl::js::typed_array_reverse\(/);
    assert.match(cpp, /bbl::ir::native_typed_from<std::uint16_t>\(/);
    assert.match(cpp, /Binding<bbl::js::Array<double>>&? \w+_tail/);
    return expectNodeOutput(t, "typed-set-source", cpp, source);
});

test("moves a typed array's run within it, overlapping either way, as Node does", (t) => {
    const source = `
const colors = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]);
console.log(colors.copyWithin(0, 4, 8).join());
const bytes = new Uint8Array([1, 2, 3, 4, 5]);
bytes.copyWithin(1, 0);
console.log(bytes.join());
bytes.copyWithin(0, 2, 4);
console.log(bytes.join());
console.log(new Int16Array([1, 2, 3, 4]).copyWithin(-1, -3, -2).join());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "typed-copy-within.ts",
    });
    return expectNodeOutput(t, "typed-copy-within", cpp, source);
});

test("constructs an AggregateError of its iterable's errors, message and cause", (t) => {
    const source = `
const first = new Error("first");
const aggregate = new AggregateError(new Set([first, "second"]), "both failed", { cause: first });
console.log(aggregate instanceof AggregateError, aggregate instanceof Error, aggregate.name, aggregate.message);
console.log(aggregate.errors.length, aggregate.errors[0] === first, aggregate.errors[1], aggregate.cause === first);
console.log(Object.keys(aggregate).length);
try {
    new AggregateError(1 as unknown as Iterable<unknown>);
} catch (error) {
    console.log(error instanceof TypeError);
}
`;
    const { cpp } = compileIrSource(source, {
        fileName: "aggregate-error.ts",
    });
    return expectNodeOutput(t, "aggregate-error", cpp, source);
});

test("reads a buffer through a DataView and decodes its bytes through a TextDecoder", (t) => {
    const source = `
const bytes = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0x68, 0xc3, 0xa9, 0x21]);
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
console.log(view.getUint32(0, true), view.getUint32(0), view.getUint16(2, true), view.getInt8(5), view.byteLength);
const decoder = new TextDecoder();
console.log(decoder.decode(bytes.subarray(4, 8)));
try {
    view.getUint32(6, true);
} catch (error) {
    console.log(error instanceof RangeError);
}
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-data.ts",
    });
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    // A fresh Node context has no TextDecoder: what Node prints, written out.
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-data", cpp, {
                expectedOutput: "101010256 1347093766 1541 -61 8\nhé!\ntrue\n",
                // The HostObject slot its features reach (platform:web-objects).
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("reads a DOMRect's origin, size and edges through its prototype, and writes its origin", (t) => {
    const source = `
const rect = new DOMRect(1, 2, -3, 4);
console.log(rect.x, rect.left, rect.right, rect.top, rect.bottom, rect.width);
console.log(JSON.stringify(rect), Object.keys(rect).length);
rect.x = 5;
console.log(rect.left, rect.right);
const empty = new DOMRect();
console.log(empty.width, empty.bottom);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-rect.ts",
    });
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    // A Node context has no DOMRect: what a browser prints, written out.
    return t.test(
        "generated C++ prints what a browser prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-rect", cpp, {
                expectedOutput:
                    '1 -2 1 2 6 -3\n{"x":1,"y":2,"width":-3,"height":4,"top":2,"right":1,"bottom":6,"left":-2} 0\n2 5\n0 0\n',
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("formats a number through an Intl.NumberFormat of a locale, the platform's formatter", () => {
    const { cpp, manifest } = compileIrSource(
        `function formatCount(value: number): string {
    return new Intl.NumberFormat("en-US").format(value);
}
console.log(formatCount(1234567));
`,
        { fileName: "intl-number-format.ts" },
    );
    assert.ok(manifest.features.includes("data:locale"));
    assert.match(
        cpp,
        /bbl::pal::number_format_format\(bbl::ir::unbox_engine<bbl::pal::NumberFormat>\(bbl::ir::box_engine\(bbl::pal::make_number_format\(bbl::pal::requested_locales\(std::string\("en-US"\)\), bbl::pal::NumberFormatOptions\{\}\)\), "an Intl\.NumberFormat"\), l\d+_value\)/,
    );
});

test("aborts an AbortController's signal, one object on every read, its reason the AbortError", (t) => {
    const source = `
const abort = new AbortController();
const signal = abort.signal;
console.log(signal.aborted, signal === abort.signal, signal.reason);
abort.abort();
console.log(signal.aborted, signal.reason.name);
try {
    signal.throwIfAborted();
} catch (error) {
    console.log("threw", (error as Error).name);
}
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-abort.ts",
    });
    assert.match(cpp, /bbl::ir::make_abort_controller\(\)/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-abort", cpp, {
                expectedOutput:
                    "false true undefined\ntrue AbortError\nthrew AbortError\n",
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("tells a DOMException from an Error, as Node does", (t) => {
    const source = `
function kind(run: () => unknown): void {
    try {
        run();
    } catch (error) {
        console.log(
            (error as Error).name,
            error instanceof Error,
            error instanceof DOMException,
            error instanceof TypeError,
        );
    }
}
kind(() => {
    throw new DOMException("gone", "TypeError");
});
kind(() => {
    throw new TypeError("wrong");
});
kind(() => {
    throw new Error("plain");
});
kind(() => JSON.parse("{"));
kind(() => atob("*"));
kind(() => structuredClone(() => 1));
const abort = new AbortController();
abort.abort();
kind(() => abort.signal.throwIfAborted());
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "dom-exception.ts",
    });
    // Node's own output: a vm context (`expectNodeOutput`) has no DOMException.
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/dom-exception", cpp, {
                expectedOutput: [
                    "TypeError true true false",
                    "TypeError true false true",
                    "Error true false false",
                    "SyntaxError true false false",
                    "InvalidCharacterError true true false",
                    "DataCloneError true true false",
                    "AbortError true true false",
                    "",
                ].join("\n"),
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("reads and writes a URL's components and query, and a FormData's entries by name", (t) => {
    const source = `
const url = new URL("https://example.com/a/b?x=1#h");
url.search = "?y=2";
console.log(url.href, url.pathname, url.searchParams.get("y"), url.origin, url.searchParams === url.searchParams);
const data = new FormData();
data.append("a", "1");
data.append("a", "2");
data.set("b", "3");
console.log(data.get("a"), data.getAll("a").length, data.has("b"), data.get("z"));
data.delete("a");
console.log(data.has("a"));
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-url.ts",
    });
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    return t.test(
        "generated C++ prints what a browser prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-url", cpp, {
                expectedOutput:
                    "https://example.com/a/b?y=2#h /a/b 2 https://example.com true\n1 2 true null\nfalse\n",
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("JSON serialization keeps the original receiver and length but reads live array slots", (t) => {
    const source = `
let item: { readonly x: number; readonly toJSON?: undefined } = {
    x: 7,
    get toJSON() { item = { x: 9 }; return undefined; }
};
console.log(JSON.stringify(item), item.x);
const list: Array<number | { readonly value: number }> = [];
list.push({ get value() {
    list[1] = 9;
    for (let i = 0; i < 128; ++i) list.push(i);
    list[2] = 10;
    return 7;
} }, 2, 3);
console.log(JSON.stringify(list), list.length);
const smaller: Array<number | { readonly toJSON: () => number }> = [];
smaller.push({ get toJSON() {
    smaller[0] = 99;
    smaller.length = 1;
    return () => 7;
} }, 2, 3);
console.log(JSON.stringify(smaller), smaller[0], smaller.length);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "json-live.ts",
    });
    assert.ok(manifest.features.includes("data:json-to-json"));
    return expectNodeOutput(t, "json-live", cpp, source, {
        flags: irRuntimeMacroFlags(manifest.features),
    });
});

test("stringifies an object as its toJSON returns for its key, a member returning undefined skipped", (t) => {
    const source = `
class Point {
    x: number;
    constructor(x: number) {
        this.x = x;
    }
    toJSON(key: string): { at: string; x: number } {
        return { at: key, x: this.x };
    }
}
const skip = { toJSON: (): undefined => undefined };
console.log(JSON.stringify({ p: new Point(1), list: [new Point(2)], skip, d: new Date(0) }));
console.log(JSON.stringify(new Point(3)));
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "to-json.ts",
    });
    assert.ok(manifest.features.includes("data:json-to-json"));
    // A plain record's stringify reaches no toJSON step.
    assert.ok(
        !compileIrSource("console.log(JSON.stringify({ a: [1, 'b'] }));", {
            fileName: "plain-json.ts",
        }).manifest.features.includes("data:json-to-json"),
    );
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/to-json", cpp, {
                expectedOutput:
                    '{"p":{"at":"p","x":1},"list":[{"at":"0","x":2}],"d":"1970-01-01T00:00:00.000Z"}\n{"at":"","x":3}\n',
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("a frozen object or array refuses every write path with a TypeError, as the compiled (strict) code runs", (t) => {
    const source = `
const object = Object.freeze({ a: 1 });
const array = Object.freeze([3, 1, 2]);
function attempt(label: string, run: () => unknown): void {
    try {
        console.log(label, "returned", String(run()));
    } catch (error) {
        console.log(label, "threw", (error as Error).name);
    }
}
// The compiler's code is strict: an assignment or a delete that fails throws.
attempt("object store", () => {
    (object as { a: number }).a = 2;
    return object.a;
});
attempt("object add", () => {
    (object as unknown as Record<string, number>).b = 3;
    return Object.keys(object).join();
});
attempt("object delete", () => delete (object as { a?: number }).a);
attempt("element store", () => {
    (array as number[])[0] = 9;
    return array.join();
});
attempt("length store", () => {
    (array as number[]).length = 0;
    return array.length;
});
// The array methods throw in any mode.
attempt("push", () => (array as number[]).push(4));
attempt("push spread", () => (array as number[]).push(...[4, 5]));
attempt("pop", () => (array as number[]).pop());
attempt("shift", () => (array as number[]).shift());
attempt("unshift", () => (array as number[]).unshift(0));
attempt("splice", () => (array as number[]).splice(0, 1));
attempt("sort", () => (array as number[]).sort().join());
attempt("reverse", () => (array as number[]).reverse().join());
attempt("fill", () => (array as number[]).fill(0).join());
attempt("frozen", () => Object.isFrozen(array) && Object.isFrozen(object) && !Object.isFrozen({}));
// One store site writes a plain object, then its frozen twin of one shape.
const plain = { a: 1 };
const twin = Object.freeze({ a: 1 });
for (const each of [plain, twin, plain])
    attempt("cached store", () => {
        (each as { a: number }).a = 5;
        return each.a;
    });
// A class body, a "use strict" function: strict in any file.
class Writer {
    static write(target: { a: number }): number {
        target.a = 7;
        return target.a;
    }
}
attempt("class store", () => Writer.write(object as { a: number }));
function strictStore(target: number[]): number {
    "use strict";
    target[0] = 1;
    return target[0]!;
}
attempt("strict element", () => strictStore(array as number[]));
function strictDelete(target: { a?: number }): boolean {
    "use strict";
    return delete target.a;
}
attempt("strict delete", () => strictDelete(object as { a?: number }));
`;
    const { cpp } = compileIrSource(source, { fileName: "frozen.ts" });
    return expectNodeOutput(t, "frozen", cpp, source);
});

test("a return, break or continue goes through the finally blocks it leaves, which can override it", async (t) => {
    const source = `
const order: string[] = [];
function value(n: number): number {
    try {
        if (n > 0) return n * 10;
        order.push("no return");
    } finally {
        order.push("finally " + n);
    }
    return -1;
}
function nested(): string {
    try {
        try {
            return "inner";
        } finally {
            order.push("inner finally");
        }
    } finally {
        order.push("outer finally");
    }
}
function overridden(): number {
    try {
        return 1;
    } finally {
        return 2;
    }
}
function swallowed(): string {
    for (;;) {
        try {
            throw new Error("lost");
        } finally {
                break;
        }
    }
    return "after break";
}
function caught(): number {
    try {
        throw new Error("x");
    } catch {
        return 3;
    } finally {
        order.push("after catch");
    }
}
function sideEffect(): void {
    try {
        return;
    } finally {
        order.push("void finally");
    }
}
let walk = "";
outer: for (let i = 0; i < 3; i++) {
    try {
        for (let j = 0; j < 3; j++) {
            try {
                if (j === 1) continue;
                if (i === 1) continue outer;
                if (i === 2) break outer;
                walk += i + "" + j + " ";
            } finally {
                walk += "f" + j + " ";
            }
        }
    } finally {
        walk += "F" + i + " ";
    }
}
console.log(value(2), value(0), nested(), overridden(), swallowed(), caught());
sideEffect();
console.log(walk);
console.log(order.join(", "));
`;
    const { cpp } = compileIrSource(source, { fileName: "completions.ts" });
    return expectNodeOutput(t, "completions", cpp, source);
});

test("regular expressions test, replace and construct as JavaScript does", (t) => {
    const source = `
const words = /b(an)+a/i;
console.log(words.test("BANANA"), words.test("apple"), words.source, words.flags, words.global);
console.log(String(/a\\/b/g), typeof words, words instanceof RegExp);
const global = /o/g;
console.log(global.test("foo"), global.lastIndex, global.test("foo"), global.lastIndex, global.test("foo"), global.lastIndex);
global.lastIndex = 0;
console.log("hello world".replace(/o/g, "0"), "abc".replace(/(b)/, "[$1]"));
console.log("abc".replace(/b/g, (match: string) => match.toUpperCase()));
console.log("a1b22c".replace(/(\\d+)/g, (match: string, digits: string, offset: number) => "<" + digits.length + "@" + offset + ">"));
console.log("aba".replace("a", (match: string, offset: number) => match + offset));
const sources = ["(b)"];
sources.push("(c)");
let text = "abc";
for (const pattern of sources) text = text.replace(new RegExp(pattern, "g"), (match: string, group: string) => group.toUpperCase());
console.log(text, new RegExp("x", "i").test("X"), String(new RegExp("")));
try {
    "aa".replaceAll(/a/, "b");
} catch (error) {
    console.log((error as Error).name);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "regexps.ts" });
    return expectNodeOutput(t, "regexps", cpp, source);
});

test("dates keep their time value and UTC fields as JavaScript does", (t) => {
    const source = `
const epoch = new Date(5);
const copy = new Date(epoch);
console.log(epoch.getTime(), copy.getTime(), copy !== epoch, epoch instanceof Date, typeof epoch);
console.log(JSON.stringify({ when: epoch, never: new Date(NaN) }));
console.log(epoch, [new Date(NaN)]);
console.log(+epoch, epoch.valueOf() < Date.now(), copy.setTime(8.64e15 + 1), copy.getTime());
const shape: { getTime(): number; toISOString(): string } = epoch;
console.log(shape.getTime(), shape.toISOString());
try {
    new Date(NaN).toISOString();
} catch (error) {
    console.log((error as Error).name);
}
const stamp = Date.now;
console.log(stamp() > 1e12);
const saved = { at: new Date(1700000000123).toISOString() };
console.log(new Date(saved.at).getTime(), new Date("2020-02-03").getTime());
`;
    const { cpp } = compileIrSource(source, { fileName: "dates.ts" });
    // Local time is the platform's: its forms refuse at their site.
    for (const [use, detail] of [
        [
            "new Date(2020, 1)",
            "A Date of calendar fields reads them in local time, which is not spelled yet.",
        ],
        [
            "new Date(5).getFullYear()",
            "The library operation Date.prototype.getFullYear is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(`console.log(${use});`, {
                    fileName: "local-dates.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    return expectNodeOutput(t, "dates", cpp, source);
});

test("generators run lazily, delegate and close their iterations as JavaScript does", (t) => {
    const source = `
const log: string[] = [];
function* count(limit: number, step = log.push("default")): Generator<number> {
    try {
        for (let i = 0; i < limit; i += step) yield i;
    } finally {
        log.push("closed " + limit);
    }
}
const lazy = count(3);
log.push("made");
console.log(log.join(), lazy.next().value, lazy.next().value);
console.log(JSON.stringify(lazy.return(7)), JSON.stringify(lazy.next()), log.join());
function* outer(): Generator<number | undefined> {
    yield* count(2);
    yield;
    yield* [5, 6];
}
console.log([...outer()].join("|"));
for (const value of outer()) if (value === 1) break;
console.log(log.join());
try {
    Array.from(count(4), (value: number) => {
        if (value > 0) throw new Error("mapper");
        return value;
    });
} catch (error) {
    console.log((error as Error).message, log.at(-1));
}
const failure = new Error("close");
function* broken(): Generator<number> {
    try { yield 1; } finally { throw failure; }
}
function* nested(): Generator<number> {
    for (const value of broken()) yield value;
}
const inner = nested();
inner.next();
try { inner.return(undefined); } catch (error) { console.log(error === failure); }
`;
    const { cpp } = compileIrSource(source, { fileName: "generators.ts" });
    for (const [use, detail] of [
        [
            "function* g(): Generator<number, number> { yield 1; return 2; }\nconsole.log([...g()]);",
            "A generator's return value (its done result's value) is not spelled yet.",
        ],
        [
            "function* g(): Generator<number, void, number> { const x = yield 1; console.log(x); }\nconsole.log([...g()]);",
            "The value of a yield (what next(v) passes in) is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () => compileIrSource(use, { fileName: "generator-refusals.ts" }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    return expectNodeOutput(t, "generators", cpp, source);
});

test("console methods run their arguments, also called through a value", (t) => {
    const source = `
let n = 0;
function next(): number {
    return ++n;
}
console.error("e", next());
console.warn(next());
console.info(next(), next());
console.debug();
const report = console.error;
report(next());
[next()].forEach(console.warn);
console.log(n);
`;
    const { cpp } = compileIrSource(source, { fileName: "console-erased.ts" });
    return expectNodeOutput(t, "console-erased", cpp, source);
});

test("a product build of a console program writes nothing, its arguments still run", (t) => {
    const source = `
let n = 0;
console.log("written only where observed", ++n);
const log = console.log;
log(++n);
if (n !== 2) throw new Error("arguments " + n);
`;
    const { cpp } = compileIrSource(source, { fileName: "console-product.ts" });
    assert.ok(!cpp.includes("BBL_IR_OBSERVE_CONSOLE"), cpp);
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-emit/console-product", cpp, {
            expectedOutput: "",
        });
    });
});

test("a store to a library global's member that no stage consumed refuses at its site", () => {
    for (const [source, detail] of [
        [
            "Math.random = () => 0.5;\nconsole.log(Math.random());",
            "A store to the library's 'Math.random' is not spelled yet.",
        ],
        [
            "JSON.parse = () => ({});",
            "A store to the library's 'JSON.parse' is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () => compileIrSource(source, { fileName: "library-store.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail === detail &&
                error.line === 1 &&
                error.column === 1,
        );
});

test("emission refuses what it does not spell at the IR node's site", () => {
    const refuses = (
        source: string,
        detail: string,
        line: number,
        column: number,
    ): void =>
        assert.throws(
            () => compileIrSource(source, { fileName: "refusals.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail === detail &&
                error.line === line &&
                error.column === column,
        );
    refuses(
        `
function* wait(): Generator<number, number> { yield 1; return 2; }
const value = Math.cbrt(8);
const later = Date();
`,
        "Date called without new is the local time as a string, which is not spelled yet.",
        4,
        15,
    );
    refuses(
        `
function* wait(): Generator<number, number> { yield 1; return 2; }
wait();
`,
        "A generator's return value (its done result's value) is not spelled yet.",
        2,
        63,
    );
});

test("an unreachable object cycle is collected", { skip: !native }, () => {
    const output = runGeneratedProgram(
        native!,
        "ir-emit/cycles",
        `#include <bblite/ir_runtime.hpp>

int main() {
    {
        bbl::ir::PropertyCache cache;
        const auto a = bbl::ir::make_object(bbl::ir::Shape::literal({}), {});
        const auto b = bbl::ir::make_object(bbl::ir::Shape::literal({}), {});
        bbl::ir::set(a, "next", b, cache);
        bbl::ir::set(b, "next", a, cache);
        // Objects adding the same properties in the same order share their shapes.
        const bool shared = (*a.get_if<bbl::ir::ObjectRef>())->shape == (*b.get_if<bbl::ir::ObjectRef>())->shape;
        std::printf("%d %zu ", shared ? 1 : 0, bbl::js::managed_node_count());
    }
    bbl::js::collect_cycles();
    std::printf("%zu\\n", bbl::js::managed_node_count());
}
`,
    );
    assert.equal(output.replaceAll("\r\n", "\n"), "1 2 0\n");
});

test(
    "boxed typed-array set preserves raw bits, overlapping views and offset errors",
    { skip: !native },
    () => {
        const output = runGeneratedProgram(
            native!,
            "ir-emit/typed-set",
            `#include <bblite/ir_runtime.hpp>
#include <cassert>
#include <cstdio>

int main() {
    using namespace bbl;
    js::U32Array bits{0, 0x7f800123, 0x80000000, 42, 0};
    const auto src = ir::typed_value(js::F32Array(bits.buffer(), 4, 2));
    const auto dst = ir::typed_value(js::F32Array(bits.buffer(), 4, 3));
    ir::typed_set(dst, src, 1.9);
    assert(bits.load(2) == 0x7f800123 && bits.load(3) == 0x80000000);
    ir::typed_set(src, ir::typed_subarray(dst, 1, 3), std::numeric_limits<double>::quiet_NaN());
    assert(bits.load(1) == 0x7f800123 && bits.load(2) == 0x80000000);
    const auto rejects = [](const ir::Value& target, const ir::Value& source, double offset, const char* name) {
        try {
            ir::typed_set(target, source, offset);
            assert(false);
        } catch (const js::NamedError& error) {
            assert(error.name == name);
        }
    };
    rejects(dst, src, 2, "RangeError");
    rejects(dst, src, -1, "RangeError");
    rejects(dst, src, std::numeric_limits<double>::infinity(), "RangeError");
    assert(bits.load(3) == 0x80000000 && bits.load(4) == 0);
    const auto empty = ir::typed_value(js::F32Array{});
    ir::typed_set(dst, empty, 3);
    rejects(dst, empty, 4, "RangeError");
    const auto missing = [&](double index) {
        ir::set_element<float>(dst, index, 7.0);
        assert(std::isnan(ir::element_number<float>(dst, index)));
        try {
            static_cast<void>(ir::element_number_checked<float>(dst, index));
            assert(false);
        } catch (const std::logic_error&) {
            // A checked number read must reject undefined, not turn it into NaN.
        }
    };
    missing(3);
    missing(0.5);
    static_cast<void>(bits.buffer().detach());
    missing(0);
    rejects(dst, empty, 0, "TypeError");
    rejects(empty, src, 0, "TypeError");
    js::U16Array words{1, 2, 3, 4};
    ir::typed_set(ir::typed_value(words), ir::typed_value(js::TypedArray<std::uint8_t>(words.buffer(), 0, 4)));
    js::U16Array alias{1, 2, 3, 4};
    ir::native_typed_set(alias, js::TypedArray<std::uint8_t>(alias.buffer(), 0, 4));
    for (std::size_t i = 0; i < words.size(); ++i)
        assert(alias.load(i) == words.load(i));
    // Array-like set reads the original length but converts each slot in order.
    // A user conversion can replace later numbers and remove the last slot.
    static js::Array<ir::Value> input;
    static const ir::Class conversion{
        "Conversion", nullptr,
        {{"toString", [](const ir::Value&, ir::Args) {
             input.resize(2);
             input[1] = ir::Value(11.5);
             return ir::Value(std::string("6.25"));
         }}},
        {}, nullptr, {}};
    js::F32Array output(5);
    for (bool boxed : {true, false}) {
        input = {ir::make_instance(conversion), ir::Value(2.0), ir::Value(3.0)};
        if (boxed)
            ir::typed_set(ir::typed_value(output), ir::Value(input), 1);
        else
            ir::native_typed_set(output, input, 1);
        assert(output.load(0) == 0 && output.load(1) == 6.25f && output.load(2) == 11.5f &&
               std::isnan(output.load(3)) && output.load(4) == 0);
    }
    // An array-like need not be iterable. It reads length and the indexed properties.
    const auto object = ir::make_object(ir::Shape::literal({"length", "0", "2"}),
                                        {ir::Value(3.0), ir::Value(1.25), ir::Value(-3.0)});
    ir::typed_set(ir::typed_value(output), object);
    assert(output.load(0) == 1.25f && std::isnan(output.load(1)) && output.load(2) == -3.f);
    js::U8CArray bytes(5);
    const auto clamped = ir::typed_value(bytes);
    ir::typed_set(clamped, ir::typed_value(js::F64Array{-1, 2.5, 3.5, 300}), -0.5);
    ir::typed_set(clamped, ir::Value(js::Array<ir::Value>{ir::Value(7.0)}), 4);
    assert(bytes.load(0) == 0 && bytes.load(1) == 2 && bytes.load(2) == 4 &&
           bytes.load(3) == 255 && bytes.load(4) == 7);
    std::printf("%u %u %u %u\\n", unsigned(words.load(0)), unsigned(words.load(1)),
                unsigned(words.load(2)), unsigned(words.load(3)));
}
`,
        );
        assert.equal(output.trim(), "1 0 2 0");
    },
);

test(
    "an engine operation's typed-array argument shares the value's buffer, of its element type",
    { skip: !native },
    () => {
        const output = runGeneratedProgram(
            native!,
            "ir-emit/typed-array-bridge",
            `#include <bblite/ir_runtime.hpp>
#include <cstdio>

int main() {
    const auto values = bbl::ir::make_typed<float>(bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(1.0), bbl::ir::Value(2.0)}));
    auto typed = bbl::ir::typed_array<float>(values, "setEffectUniforms");
    // The native call's vector is the value's own storage.
    const std::vector<float>& uniforms = typed;
    typed.store(0, 5.0f);
    std::printf("%zu %s\\n", uniforms.size(), bbl::ir::typed_join(values).c_str());
    for (const auto& other : {bbl::ir::make_typed<std::uint32_t>(bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(1.0)})), bbl::ir::Value(1.0)}) {
        try {
            static_cast<void>(bbl::ir::typed_array<float>(other, "setEffectUniforms"));
        } catch (const bbl::js::NamedError& error) {
            std::printf("%s: %s\\n", error.name.c_str(), error.what());
        }
    }
}
`,
        );
        assert.equal(
            output.replaceAll("\r\n", "\n"),
            "2 5,2\nTypeError: setEffectUniforms takes a Float32Array.\nTypeError: setEffectUniforms takes a Float32Array.\n",
        );
    },
);

test(
    "an engine operation's typed-array argument of several element types is the view the value holds",
    { skip: !native },
    () => {
        const output = runGeneratedProgram(
            native!,
            "ir-emit/typed-array-of-bridge",
            `#include <bblite/ir_runtime.hpp>
#include <cstdio>

int main() {
    const bbl::js::Array<bbl::ir::Value> lanes{bbl::ir::Value(1.0), bbl::ir::Value(2.0)};
    for (const auto& value : {bbl::ir::make_typed<float>(bbl::ir::Value(lanes)), bbl::ir::make_typed<double>(bbl::ir::Value(lanes))}) {
        const auto matrices = bbl::ir::typed_array_of<float, double>(value, "setThinInstances");
        std::printf("%zu ", matrices.index());
    }
    try {
        static_cast<void>(bbl::ir::typed_array_of<float, double>(bbl::ir::make_typed<std::uint8_t>(bbl::ir::Value(lanes)), "setThinInstances"));
    } catch (const bbl::js::NamedError& error) {
        std::printf("%s: %s\\n", error.name.c_str(), error.what());
    }
}
`,
        );
        assert.equal(
            output.replaceAll("\r\n", "\n"),
            "0 1 TypeError: setThinInstances takes a Float32Array or a Float64Array.\n",
        );
    },
);

test(
    "an engine operation's optional typed-array argument is none where it is undefined, a TypeError where it is null, held as a value or natively",
    { skip: !native },
    () => {
        const output = runGeneratedProgram(
            native!,
            "ir-emit/optional-typed-array-bridge",
            `#include <bblite/ir_runtime.hpp>
#include <cstdio>

int main() {
    const auto values = bbl::ir::make_typed<float>(bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(1.0), bbl::ir::Value(2.0)}));
    const auto typed = bbl::ir::typed_array<float>(values, "updateMeshGeometry");
    std::printf("%d %d %d %d\\n",
        bbl::ir::optional_typed_array<float>(values, "updateMeshGeometry").has_value(),
        bbl::ir::optional_typed_array<float>(bbl::ir::Value(), "updateMeshGeometry").has_value(),
        bbl::ir::optional_typed_array<float>(typed, "updateMeshGeometry").has_value(),
        bbl::ir::optional_typed_array<float>(std::optional<bbl::js::TypedArray<float>>(), "updateMeshGeometry").has_value());
    for (const auto& other : {bbl::ir::Value(bbl::js::Null{}), bbl::ir::Value(7.0)}) {
        try {
            static_cast<void>(bbl::ir::optional_typed_array<float>(other, "updateMeshGeometry"));
        } catch (const bbl::js::NamedError& error) {
            std::printf("%s: %s\\n", error.name.c_str(), error.what());
        }
    }
}
`,
        );
        assert.equal(
            output.replaceAll("\r\n", "\n"),
            "1 0 1 0\nTypeError: updateMeshGeometry takes a Float32Array.\nTypeError: updateMeshGeometry takes a Float32Array.\n",
        );
    },
);

test("refuses a dynamic import emission still reaches, at its site", () => {
    assert.throws(
        () =>
            compileIrSource(
                `async function load(): Promise<unknown> {
    return await import("./helpers.js");
}
load();
`,
                { fileName: "dynamic-import.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail === "A dynamic import is not spelled yet." &&
            error.line === 2,
    );
});

test("formats a run-time number with toPrecision as Node does", (t) => {
    const source = `
const values = [0, -0, 1, -1, 2.5, 0.5, 1.45, 123.456, 99.99, 0.000123, 1e-7, 5e-7, 123456789, 1e21, -0.00001, 6.02214076e23, NaN, Infinity, -Infinity];
const lines: string[] = [];
for (const value of values)
    for (const digits of [1, 2, 3, 6, 12, 21])
        lines.push(value.toPrecision(digits));
lines.push((2 / 3).toPrecision());
console.log(lines.join(" "));
`;
    const { cpp } = compileIrSource(source, { fileName: "to-precision.ts" });
    return expectNodeOutput(t, "to-precision", cpp, source);
});

test("holds nested maps and nested optionals structurally without delimiter corruption", () => {
    const inner = heldMap("string", "number");
    const outer = heldMap("string", inner);
    const extracted = entriesOf(outer);
    assert.ok(extracted);
    assert.equal(extracted.key, "string");
    assert.ok(heldEquals(extracted.value, inner));

    // A map whose key is itself a map used to split at the first `|`.
    const keyedByMap = heldMap(inner, heldMap("number", "boolean"));
    const keyedEntries = entriesOf(keyedByMap);
    assert.ok(keyedEntries);
    assert.ok(heldEquals(keyedEntries.key, inner));
    assert.ok(heldEquals(keyedEntries.value, heldMap("number", "boolean")));

    const nestedEntry = entryOf(heldEntry(inner, heldOptional("null", inner)));
    assert.ok(nestedEntry);
    assert.ok(heldEquals(nestedEntry.key, inner));
    const optionalInner = optionalOf(nestedEntry.value);
    assert.ok(optionalInner);
    assert.equal(optionalInner.absent, "null");
    assert.ok(heldEquals(optionalInner.value, inner));

    const doubleOptional = heldOptional(
        "undefined",
        heldOptional("null", "number"),
    );
    const outerOptional = optionalOf(doubleOptional);
    assert.ok(outerOptional);
    assert.equal(outerOptional.absent, "undefined");
    const innerOptional = optionalOf(outerOptional.value);
    assert.ok(innerOptional);
    assert.equal(innerOptional.absent, "null");
    assert.equal(innerOptional.value, "number");
    assert.equal(formatHeld(outer), "map:string|map:string|number");
});

test("compiles nested native Map<string, Map<string, number>> without corrupting types", (t) => {
    const source = `
const grid = new Map<string, Map<string, number>>();
const row = new Map<string, number>();
row.set("x", 42);
grid.set("a", row);
const found = grid.get("a");
console.log(found ? found.get("x") : -1);
for (const [k, inner] of grid) {
    console.log(k, inner.get("x"));
}
`;
    const { cpp } = compileIrSource(source, { fileName: "nested-map.ts" });
    assert.match(
        cpp,
        /bbl::js::Map<std::string, bbl::js::Map<std::string, double>>/,
    );
    return expectNodeOutput(t, "nested-map", cpp, source);
});

test("does not mistake string literals containing 'co_await ' for IR awaits", () => {
    const source = `
function syncCheck(flag: boolean, box?: { label?: string }): string {
    const base = { a: "co_await base" };
    const literal = { ...base, b: "co_await member" };
    const chained = box?.label ?? "co_await fallback";
    const logical = ("co_await left" || "co_await right") + (chained ?? "co_await nullish");
    const branch = flag ? "co_await then" : "co_await else";
    return literal.a + literal.b + logical + branch;
}
async function asyncCheck(flag: boolean, p: Promise<string | undefined>): Promise<string> {
    const base = { a: "co_await async-base" };
    const literal = { ...base, b: "co_await async-member" };
    const settled = (await p) ?? "co_await after-await";
    const branch = flag ? await p : "co_await branch";
    return literal.a + literal.b + settled + (branch ?? "");
}
console.log(syncCheck(true));
void asyncCheck(false, Promise.resolve("ok"));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "co-await-literal.ts",
    });
    assert.match(cpp, /"co_await member"/);
    assert.match(cpp, /"co_await fallback"/);
    assert.match(cpp, /"co_await async-member"/);

    // A real `await` inside an object spread is hoisted before the spread lambda.
    const spread = compileIrSource(
        `async function spreadAwait(p: Promise<number>): Promise<unknown> {
    const base = { x: 1 };
    return { ...base, y: await p };
}
void spreadAwait(Promise.resolve(1));
`,
        { fileName: "await-in-spread.ts" },
    ).cpp;
    assert.match(spread, /co_await bbl::ir::awaited\(/);
    assert.doesNotMatch(spread, /\[&\]\([^)]*\)[^{]*\{[^}]*co_await /);
});

test("carries expression precedence cleanly into conditions, logical ops, and comparisons", (t) => {
    const source = `
function check(a: number, b: number, c: boolean, d: boolean): string {
    const out: string[] = [];
    if (a === b) out.push("eq");
    if (a < b && c || d) out.push("and-or");
    if (d || a < b && c) out.push("or-and");
    if (!(a === b && c)) out.push("not-and");
    if (!c === d) out.push("not-eq");
    if ((a < b) === c) out.push("lt-eq");
    let k = 0;
    while (k < 2 && c || k === 0) {
        out.push("w" + k);
        k++;
    }
    switch (a) {
        case 1:
            out.push("s1");
            break;
        default:
            out.push("sd");
    }
    const items = [10, 20, 30];
    let slot: number | undefined = items[1];
    out.push(String(items[k - 1]), String(slot ?? -1));
    slot = undefined;
    out.push(String(slot ?? -2));
    return out.join(",");
}
console.log(check(1, 2, true, false));
console.log(check(2, 2, false, true));
`;
    const { cpp } = compileIrSource(source, { fileName: "precedence.ts" });
    // Top-level conditions omit redundant outer parentheses while keeping
    // required grouping for && inside ||, ! over compound tests, and comparisons.
    assert.match(cpp, /if \(l0_a == l1_b\) \{/);
    assert.match(cpp, /if \(\(l0_a < l1_b && l2_c\) \|\| l3_d\) \{/);
    assert.match(cpp, /if \(l3_d \|\| \(l0_a < l1_b && l2_c\)\) \{/);
    assert.match(cpp, /if \(!\(l0_a == l1_b && l2_c\)\) \{/);
    assert.match(cpp, /if \(\(!l2_c\) == l3_d\) \{/);
    assert.match(cpp, /if \(\(l0_a < l1_b\) == l2_c\) \{/);
    assert.match(
        cpp,
        /for \(; \(l5_k < 2\.0 && l2_c\) \|\| l5_k == 0\.0; \) \{/,
    );
    assert.match(cpp, /if \(t\d+ == 1\.0\) t\d+ = 0;/);
    return expectNodeOutput(t, "precedence", cpp, source);
});

test("structural ReadonlyMap and ReadonlySet views dispatch methods as Node does", (t) => {
    const source = `
const backing = new Map<string, number[]>([["a", [1, 2]], ["b", [3]]]);
const viewEntries = function* (): IterableIterator<[string, readonly number[]]> {
    for (const [k, v] of backing) yield [k, Object.freeze([...v])];
};
const viewValues = function* (): IterableIterator<readonly number[]> {
    for (const v of backing.values()) yield Object.freeze([...v]);
};
const mapView = Object.freeze({
    get size() { return backing.size; },
    get(key: string) {
        const list = backing.get(key);
        return list ? Object.freeze([...list]) : undefined;
    },
    has(key: string) { return backing.has(key); },
    keys() { return backing.keys(); },
    values: viewValues,
    entries: viewEntries,
    forEach(
        cb: (value: readonly number[], key: string, map: ReadonlyMap<string, readonly number[]>) => void,
        thisArg?: unknown,
    ) {
        for (const [k, v] of viewEntries()) cb.call(thisArg, v, k, mapView);
    },
    [Symbol.iterator]: viewEntries,
}) as ReadonlyMap<string, readonly number[]>;

class CustomSetView {
    readonly #items: string[];
    constructor(items: string[]) { this.#items = items; }
    get size() { return this.#items.length; }
    has(value: string) { return this.#items.includes(value); }
    *keys(): SetIterator<string> { for (const x of this.#items) yield x; }
    *values(): SetIterator<string> { for (const x of this.#items) yield x; }
    *entries(): SetIterator<[string, string]> { for (const x of this.#items) yield [x, x]; }
    forEach(cb: (value: string, key: string, set: ReadonlySet<string>) => void, thisArg?: unknown) {
        for (const x of this.#items) cb.call(thisArg, x, x, this as unknown as ReadonlySet<string>);
    }
}

const setView = new CustomSetView(["x", "y"]) as unknown as ReadonlySet<string>;
console.log(
    mapView.size,
    mapView.has("a"),
    mapView.has("z"),
    mapView.get("a")?.join(","),
    mapView.get("z"),
    [...mapView.keys()].join("|"),
    [...mapView.values()].map((v) => v.join("+")).join("|"),
    [...mapView.entries()].map(([k, v]) => k + ":" + v.length).join("|"),
    [...mapView].map(([k, v]) => k + "=" + v[0]).join("|"),
);
const log: string[] = [];
const ctx = { tag: "ctx" };
mapView.forEach(function (this: { tag: string }, v, k) {
    log.push(this.tag + ":" + k + ":" + v.length);
}, ctx);
const real = new Map<string, number>([["m", 7]]);
real.forEach(function (this: { tag: string }, v, k) {
    log.push(this.tag + ":" + k + "=" + v);
}, ctx);
console.log(log.join(","));
console.log(
    setView.size,
    setView.has("x"),
    setView.has("w"),
    [...setView.keys()].join(","),
    [...setView.values()].join(","),
    [...setView.entries()].map(([a, b]) => a + "/" + b).join(","),
);
const setLog: string[] = [];
setView.forEach((v, k) => setLog.push(k + ":" + v));
console.log(setLog.join(","));
try {
    const fn = backing.get;
    fn.call({} as Map<string, number[]>, "a");
    console.log("brand-missed");
} catch (error) {
    console.log("brand", (error as Error).name);
}
`;
    const { cpp } = compileIrSource(source, {
        fileName: "structural-collections.ts",
    });
    return expectNodeOutput(t, "structural-collections", cpp, source);
});

test("executes native WeakMap, 3-arg typed fill, cross-type/dynamic typed set, array length grow, optional-chain nullish coalescing, and unboxed Number predicates as Node does", (t) => {
    const source = `
class Counter {
    value = 0;
    add(n: number): number {
        this.value += n;
        return this.value;
    }
}
const registry = new WeakMap<object, Counter>();
const a = { tag: "a", data: new Float32Array(6) };
const b = { tag: "b", data: new Float32Array(6) };
function inc(owner: { tag: string; data: Float32Array }, delta: number): number {
    let c = registry.get(owner);
    if (!c) {
        c = new Counter();
        registry.set(owner, c);
    }
    return c.add(delta);
}
const src64 = new Float64Array([10, 20]);
a.data.fill(3, 1, 5);
a.data.set(src64, 2);
const dynSrc = JSON.parse("[9, 8]") as number[];
b.data.fill(1, -3);
b.data.set(dynSrc, 1);

const growable: number[] = [1, 2];
growable.length = 4;
growable[2] = 30;
growable[3] = 40;
const sparse: (number | undefined)[] = [1, undefined];
sparse.length = 4;
const shrinkable: number[] = [1, 2, 3, 4];
shrinkable.length = 2;

function pickOptional(flag: boolean): number[] | null {
    return flag ? [4, 5, 6] : null;
}
const optA = pickOptional(true) ?? undefined;
const optB = pickOptional(false) ?? undefined;

const nums: number[] = [0, 3.5, 42, Number.NaN, Number.POSITIVE_INFINITY];
const checks = nums.map((x) => [
    Number.isFinite(x),
    Number.isNaN(x),
    Number.isInteger(x),
    Number.isSafeInteger(x),
    Boolean(x),
    Number(x) === x,
].join(","));

console.log(
    inc(a, 2),
    inc(a, 5),
    registry.has(a),
    registry.has(b),
    registry.delete(a),
    registry.has(a),
    a.data[0], a.data[1], a.data[2], a.data[3], a.data[4], a.data[5],
    b.data[0], b.data[1], b.data[2], b.data[3], b.data[4], b.data[5],
    growable.length, growable[0], growable[2], growable[3],
    sparse.length, sparse[3] === undefined,
    shrinkable.length, shrinkable[1],
    optA?.length, optB?.length,
    checks.join("|"),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-debox-parity.ts",
    });
    assert.match(cpp, /bbl::js::WeakMap</);
    assert.match(cpp, /bbl::ir::native_weak_map_/);
    assert.match(cpp, /bbl::ir::native_typed_fill\(/);
    assert.match(cpp, /bbl::ir::native_typed_set\(/);
    assert.match(cpp, /bbl::js::array_set_length\(/);
    assert.doesNotMatch(cpp, /bbl::ir::number_is_finite\(bbl::ir::box\(/);
    return expectNodeOutput(t, "native-debox-parity", cpp, source);
});

test("updating a counter keeps interface dispatch arguments native", (t) => {
    const source = `
interface Item { values: Float32Array }
interface Reader { read(item: Item): number }
class IndexReader implements Reader {
    index = 0;
    read(item: Item) { return item.values[this.index++]!; }
}
const last: Reader = { read: item => item.values[2]! };
function visit(reader: Reader, item: Item) { return reader.read(item); }
const first = new IndexReader();
const item = { values: new Float32Array([3, 5, 7]) };
console.log(visit(first, item), visit(last, item), visit(first, item));
`;
    const { cpp } = compileIrSource(source, { fileName: "update-dispatch.ts" });
    assert.doesNotMatch(cpp, /bbl::ir::calls_tagged_closure</);
    assert.match(cpp, /bbl::js::Ref<native_\d+>&? \w+_item/);
    assert.match(cpp, /bbl::ir::native_typed_from<float>\(/);
    return expectNodeOutput(t, "update-dispatch", cpp, source);
});

test("optional native callbacks keep numeric buffers native and skip absent arguments", (t) => {
    const source = `
let calls = 0;
function send(data: Float32Array, cb?: (values: Float32Array, n: number) => void) {
    cb?.(data, ++calls);
}
const data = new Float32Array(2);
send(data);
send(data, (values, n) => { values[0] = n; });
send(data, (values, n) => { values[1] = n + 4; });
console.log(calls, data[0], data[1]);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "optional-dispatch.ts",
    });
    assert.match(
        cpp,
        /std::optional<bbl::js::FunctionRef<void\(bbl::js::TypedArray<float>, double\), callable_\d+>>/,
    );
    return expectNodeOutput(t, "optional-dispatch", cpp, source);
});

test("closed-set polymorphic interface dispatch matches Node across classes, capturing closures, and this-reading literals", (t) => {
    const source = `interface SimState {
    xs: Float32Array;
    label: string;
}
interface Driver {
    step(state: SimState, dt: number): number;
}
class RealDriver implements Driver {
    accum = 0;
    step(state: SimState, dt: number): number {
        this.accum += dt;
        state.xs[0] = (state.xs[0] ?? 0) + this.accum;
        return this.accum;
    }
}
const flatDriver: Driver = {
    step(state: SimState, dt: number): number {
        state.xs[1] = (state.xs[1] ?? 0) + dt * 2;
        return dt * 2;
    },
};
let spyHits = 0;
const spyDriver: Driver = {
    step(state: SimState, dt: number): number {
        spyHits += 1;
        state.xs[0] = (state.xs[0] ?? 0) + dt * spyHits;
        return spyHits;
    },
};
const selfDriver = {
    factor: 3,
    step(state: SimState, dt: number): number {
        state.xs[1] = (state.xs[1] ?? 0) + dt * this.factor;
        return this.factor;
    },
};
function runStep(drivers: Driver[], state: SimState, dt: number): number {
    let sum = 0;
    for (const driver of drivers) sum += driver.step(state, dt);
    return sum;
}
const state: SimState = { xs: new Float32Array(2), label: "ok" };
const drivers: Driver[] = [new RealDriver(), flatDriver, spyDriver, selfDriver];
const r1 = runStep(drivers, state, 1.5);
const r2 = runStep(drivers, state, 2.0);
console.log(r1, r2, state.xs[0], state.xs[1], state.label, spyHits);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "closed-interface-dispatch.ts",
    });
    assert.match(
        cpp,
        /native_if<bbl::js::Ref<native_\d+>>\(object\); self_ && \*self_\) return f\d+_RealDriver_step\(\(\*self_\)/,
    );
    assert.match(cpp, /bbl::ir::calls_tagged_closure</);
    assert.doesNotMatch(cpp, /bbl::ir::call_method\(/);
    return expectNodeOutput(t, "closed-interface-dispatch", cpp, source);
});

test("keeps native dictionaries native through Object.keys and Object.entries and matches Node", (t) => {
    const source = `interface Entry {
    tag: string;
    score: number;
}
const scores: Record<string, number> = {};
scores["b"] = 20;
scores["2"] = 2;
scores["a"] = 10;
scores["0"] = 0;

const keys = Object.keys(scores);
const keyList: string[] = [];
for (const k of keys) keyList.push(k);

const entrySum: string[] = [];
for (const [k, v] of Object.entries(scores)) entrySum.push(k + "=" + v);

const dynamicEntries = Object.entries(scores);

const items: Record<string, Entry> = {};
items["beta"] = { tag: "B", score: 5 };
items["1"] = { tag: "ONE", score: 1 };
items["alpha"] = { tag: "A", score: 3 };
const itemKeys = Object.keys(items);
const itemSummary: string[] = [];
for (const [k, v] of Object.entries(items)) {
    v.score += 1;
    itemSummary.push(k + ":" + v.tag + ":" + v.score);
}

console.log(
    keyList.join(","),
    entrySum.join(","),
    dynamicEntries.length,
    dynamicEntries[0]?.[0],
    dynamicEntries[0]?.[1],
    itemKeys.join(","),
    itemSummary.join(","),
    items["alpha"]?.score,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-dictionary-keys-entries.ts",
    });
    assert.match(cpp, /bbl::js::Dictionary<std::string, double>/);
    assert.match(cpp, /bbl::js::Dictionary<std::string, bbl::js::Ref<native_/);
    assert.match(cpp, /bbl::ir::record_keys\(/);
    assert.match(cpp, /bbl::ir::record_native_entries\(/);
    assert.match(cpp, /bbl::ir::record_entries\(/);
    assert.doesNotMatch(cpp, /bbl::ir::object_keys\(/);
    assert.doesNotMatch(cpp, /bbl::ir::object_entries\(/);
    return expectNodeOutput(t, "native-dictionary-keys-entries", cpp, source);
});

test("holds sets of native values natively with forEach, values(), and non-array iterables", (t) => {
    const source = `interface Node {
    id: number;
    label: string;
}
const n1: Node = { id: 1, label: "one" };
const n2: Node = { id: 2, label: "two" };
const n3: Node = { id: 3, label: "three" };

const nodeSet = new Set<Node>();
nodeSet.add(n1);
nodeSet.add(n2);
nodeSet.add(n1);
const copiedNodes = new Set(nodeSet);
copiedNodes.add(n3);

const viaForEach: string[] = [];
copiedNodes.forEach((v, k) => {
    viaForEach.push((v === k ? "same:" : "diff:") + v.id + ":" + v.label);
});

const viaValues: number[] = [];
for (const v of copiedNodes.values()) viaValues.push(v.id);
const spreadValues = [...copiedNodes.values()];

const byName = new Map<string, Node>();
byName.set("first", n1);
byName.set("second", n3);
const fromMapValues = new Set(byName.values());
const fromMapKeys = new Set(byName.keys());

const typed = new Float32Array([3, 1, 3, 2]);
const fromTyped = new Set(typed);
const fromString = new Set("abca");

function* genNums(): Generator<number> {
    yield 10;
    yield 20;
    yield 10;
}
const fromGen = new Set(genNums());
const iter = fromGen.values();
const firstGen = iter.next();
const secondGen = iter.next();
const thirdGen = iter.next();

const flags = new Set<boolean>([true, false, true]);

console.log(
    nodeSet.size,
    copiedNodes.has(n2),
    copiedNodes.delete(n2),
    copiedNodes.has(n2),
    viaForEach.join("|"),
    viaValues.join(","),
    spreadValues.length,
    fromMapValues.size,
    fromMapValues.has(n1),
    fromMapValues.has(n2),
    [...fromMapKeys].join(","),
    [...fromTyped].join(","),
    [...fromString].join(","),
    firstGen.value,
    secondGen.value,
    thirdGen.done,
    flags.size,
    flags.has(false),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-sets-extended.ts",
    });
    assert.match(cpp, /bbl::js::Set<bbl::js::Ref<native_/);
    assert.match(cpp, /bbl::js::Set<double>/);
    assert.match(cpp, /bbl::js::Set<std::string>/);
    assert.match(cpp, /bbl::js::Set<bool>/);
    assert.match(cpp, /bbl::ir::native_set_for_each\(/);
    assert.match(cpp, /bbl::ir::native_set_from_range</);
    assert.match(cpp, /bbl::ir::native_set_from_projected</);
    assert.match(cpp, /bbl::ir::native_set_from_iterable</);
    assert.match(cpp, /bbl::ir::collection_iterator\(/);
    return expectNodeOutput(t, "native-sets-extended", cpp, source);
});

test("holds tuples of native objects natively and spreads native tuples into program calls", (t) => {
    const source = `interface Point {
    x: number;
    y: number;
}
interface Tag {
    label: string;
}
class Accum {
    total = 0;
    add(p: Point, scale: number, tag: Tag): string {
        this.total += (p.x + p.y) * scale;
        return tag.label + ":" + this.total;
    }
}
let makeCount = 0;
function makePair(x: number, y: number, label: string): [Point, Tag] {
    makeCount += 1;
    return [{ x, y }, { label }];
}
function combine(prefix: string, p: Point, tag: Tag, extra = 10): string {
    return prefix + ":" + tag.label + "(" + (p.x + p.y + extra) + ")";
}
function sum4(a: number, b: number, c: number, d: number): number {
    return a * 1000 + b * 100 + c * 10 + d;
}

const p1: Point = { x: 2, y: 3 };
const t1: Tag = { label: "alpha" };
const tuple: [Point, number, Tag] = [p1, 4, t1];
const acc = new Accum();
const r1 = acc.add(...tuple);
const r2 = combine("pre", ...makePair(5, 7, "beta"));
const r3 = combine("with", ...makePair(1, 2, "gamma"), 20);
const vec: [number, number, number, number] = [1, 2, 3, 4];
const closure = (a: number, b: number, c: number, d: number): number =>
    a + b * 2 + c * 3 + d * 4;
console.log(
    tuple[0].x,
    tuple[1],
    tuple[2].label,
    r1,
    r2,
    r3,
    makeCount,
    sum4(...vec),
    closure(...vec),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-object-tuples-and-spreads.ts",
    });
    assert.doesNotMatch(cpp, /bbl::ir::append_spread\(/);
    assert.doesNotMatch(cpp, /bbl::ir::make_array\(/);
    assert.match(cpp, /bbl::js::Ref<native_/);
    return expectNodeOutput(t, "native-object-tuples-and-spreads", cpp, source);
});

test("holds parsed JSON data as a native bbl::js::JsonValue and matches Node", (t) => {
    const source = `const raw = '{"title":"glade","count":3,"active":true,"empty":null,"items":[{"name":"oak","w":2},{"name":"pine","w":5}]}';
const doc = JSON.parse(raw);
const keys = Object.keys(doc);
let total = 0;
const names: string[] = [];
for (const item of doc.items) {
    total += item.w;
    names.push(item.name);
}
const pairs: string[] = [];
for (const [k, v] of Object.entries(doc)) {
    if (typeof v !== "object") pairs.push(k + "=" + v);
}
const forInKeys: string[] = [];
for (const k in doc) forInKeys.push(k);

doc.count = 4;
doc.added = "yes";
delete doc.empty;

console.log(
    doc.title,
    doc.count,
    doc.active === true,
    doc.empty === undefined,
    "title" in doc,
    "empty" in doc,
    Array.isArray(doc.items),
    Array.isArray(doc),
    doc.items.length,
    total,
    names.join(","),
    keys.join(","),
    pairs.join(","),
    forInKeys.join(","),
    JSON.stringify(doc),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-json-value.ts",
    });
    assert.match(cpp, /bbl::js::JsonValue/);
    assert.match(cpp, /bbl::js::json_parse\(/);
    assert.match(cpp, /bbl::ir::json_stringify_native\(/);
    assert.match(cpp, /bbl::ir::json_keys\(/);
    assert.match(cpp, /bbl::ir::json_native_entries\(/);
    assert.doesNotMatch(cpp, /bbl::ir::json_parse\(/);
    return expectNodeOutput(t, "native-json-value", cpp, source);
});

test("keeps held async promises native as bbl::js::Promise<T> and matches Node", (t) => {
    const source = `interface Item {
    id: number;
    tag: string;
}
async function makeItem(n: number): Promise<Item> {
    return { id: n, tag: "v" + n };
}
async function loadNum(n: number): Promise<number> {
    return n * 3;
}
function startItem(n: number): Promise<Item> {
    return makeItem(n);
}
async function readItem(q: Promise<Item>): Promise<number> {
    const item = await q;
    return item.id;
}
async function main(): Promise<void> {
    const p1 = makeItem(7);
    const first = await p1;
    const ps: Promise<Item>[] = [makeItem(1), startItem(2)];
    let sum = first.id;
    for (const p of ps) sum += (await p).id;
    const holder = { pending: makeItem(4) };
    sum += (await holder.pending).id;
    sum += await readItem(makeItem(5));
    let opt: Promise<number> | null = null;
    if (sum > 0) opt = loadNum(6);
    if (opt !== null) sum += await opt;
    console.log(first.tag, sum);
}
void main();
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-held-promises.ts",
    });
    assert.match(cpp, /bbl::js::Promise<bbl::js::Ref<native_/);
    assert.match(cpp, /bbl::js::Promise<double>/);
    assert.doesNotMatch(cpp, /bbl::ir::promise_object\(f[0-4]_/);
    assert.doesNotMatch(cpp, /bbl::ir::awaited\(/);
    return expectNodeOutput(t, "native-held-promises", cpp, source, {
        settled: true,
    });
});

test("keeps closures given to scheduler callbacks native and executes them", (t) => {
    const source = `const state = { total: 0 };
queueMicrotask(() => {
    state.total += 10;
});
const bump = (): void => {
    state.total += 100;
    console.log(state.total);
};
setTimeout(() => {
    state.total += 1;
}, 0);
setTimeout(bump, 0);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-scheduler-closures.ts",
    });
    assert.match(cpp, /bbl::ir::queue_microtask_callback\(/);
    assert.match(cpp, /bbl::ir::set_timer_callback\(/);
    assert.doesNotMatch(cpp, /bbl::ir::Function\(/);
    return t.test(
        "generated C++ runs native scheduler callbacks",
        { skip: !native },
        () => {
            runGeneratedProgram(
                native!,
                "ir-emit/native-scheduler-closures",
                cpp,
                {
                    expectedOutput: "111\n",
                    flags: OBSERVE_CONSOLE_FLAGS,
                },
            );
        },
    );
});

test("holds unions of primitives and of native kinds as native std::variant and matches Node", (t) => {
    const source = `function describe(v: number | string | boolean): string {
    if (typeof v === "number") return "n:" + (v * 2);
    if (typeof v === "string") return "s:" + v.toUpperCase();
    return v ? "yes" : "no";
}

class Circle {
    readonly kind = "circle";
    radius: number;
    constructor(r: number) {
        this.radius = r;
    }
}
class Rect {
    readonly kind = "rect";
    w: number;
    h: number;
    constructor(w: number, h: number) {
        this.w = w;
        this.h = h;
    }
}
function area(s: Circle | Rect): number {
    if ("radius" in s) return 3 * s.radius * s.radius;
    return s.w * s.h;
}

interface Node {
    value: number;
}
function sumMixed(x: Node | number[] | number): number {
    if (typeof x === "number") return x;
    if (Array.isArray(x)) {
        let total = 0;
        for (const n of x) total += n;
        return total;
    }
    return x.value;
}

const mixed: (number | boolean)[] = [3, false];
function inspectMember(v: unknown): string {
    return typeof v + ":" + String(v);
}
const vals: (number | string)[] = [10, "hi", 20];
let primOut = "";
for (const v of vals) primOut += describe(v) + "|";

let opt: number | string | null = null;
const wasNull = opt === null;
opt = 7;
const eq7 = opt === 7;
opt = "ok";
const eqOk = opt === "ok";

const s1: Circle | Rect = new Circle(2);
const s2: Circle | Rect = new Rect(3, 5);
const kinds = s1.kind + "," + s2.kind;

const m1: Node | number[] | number = { value: 11 };
const m2: Node | number[] | number = [1, 2, 3];
const m3: Node | number[] | number = 4;

console.log(
    primOut,
    inspectMember(mixed[0]),
    inspectMember(mixed[1]),
    inspectMember(mixed[2]),
    describe(true),
    describe(false),
    wasNull,
    eq7,
    eqOk,
    kinds,
    area(s1),
    area(s2),
    sumMixed(m1),
    sumMixed(m2),
    sumMixed(m3),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-tagged-variants.ts",
    });
    assert.match(cpp, /std::variant<bool, double, std::string>/);
    assert.match(
        cpp,
        /std::variant<bbl::js::Ref<native_\d+>, bbl::js::Ref<native_\d+>>/,
    );
    assert.match(cpp, /bbl::ir::variant_type_of\(/);
    assert.match(cpp, /bbl::ir::variant_is_array\(/);
    assert.doesNotMatch(cpp, /bbl::ir::make_object\(/);
    return expectNodeOutput(t, "native-tagged-variants", cpp, source);
});

test("cached root shapes, indexed transitions, flat shared lookup, and dictionary read/integer caches match Node", async (t) => {
    const source = `
class Base {
    baseTag: number;
    constructor(t: number) { this.baseTag = t; }
}
class Child extends Base {
    label: string;
    constructor(t: number, l: string) {
        super(t);
        this.label = l;
    }
}

// High-fanout transitions from root (> 8 distinct first keys).
let fanoutSum = 0;
for (let k = 0; k < 20; k++) {
    const o: Record<string, unknown> = {};
    const key = "k" + k;
    o[key] = k + 1;
    fanoutSum += Number(o[key]);
}

// Large shared shape (>= 8 properties) hit repeatedly by dynamic key lookup.
const table: Record<string, number> = {
    a0: 1, a1: 2, a2: 3, a3: 4, a4: 5, a5: 6, a6: 7, a7: 8, a8: 9, a9: 10,
};
let tableSum = 0;
for (let i = 0; i < 10; i++) tableSum += table["a" + i] ?? 0;

// Dictionary object: delete shifts slots -> read IC must invalidate on version bump.
function readTarget(obj: Record<string, unknown>): unknown {
    return obj.target;
}
const dict: Record<string, unknown> = { a: 1, b: 2, target: 42, c: 3 };
const beforeDelete = readTarget(dict);
delete dict.a;
const afterDelete = readTarget(dict);
const afterDelete2 = readTarget(dict);
delete dict.target;
const afterDeleteTarget = readTarget(dict);

// Integer-keyed dictionary object (> 64 keys -> dictionary mode) with delete and re-insert.
const intDict: Record<number, number> = {};
for (let i = 0; i < 80; i++) intDict[i] = i * 3;
const hit50 = intDict[50];
const miss999 = intDict[999];
delete intDict[25];
const afterDel25 = intDict[25];
const afterDel70 = intDict[70];
intDict[25] = 777;
const reinserted25 = intDict[25];

// Repeated class instances reusing cached Class::root_shape.
let instSum = 0;
for (let i = 0; i < 5; i++) {
    const c = new Child(i, "x" + i);
    instSum += c.baseTag + c.label.length;
}

console.log(
    fanoutSum,
    tableSum,
    beforeDelete,
    afterDelete,
    afterDelete2,
    afterDeleteTarget,
    hit50,
    miss999,
    afterDel25,
    afterDel70,
    reinserted25,
    instSum,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "shape-runtime-caching.ts",
    });
    return expectNodeOutput(t, "shape-runtime-caching", cpp, source);
});

test("emits nominal env_N structs, skips accessor IIFEs, simplifies void/??/field/string_view/math_extreme/deep-ternary/variant-join and matches Node", (t) => {
    const source = `class Meter {
    private _v = 10;
    get reading(): number {
        return this._v;
    }
}
const m = new Meter();
const box = { a: 3, b: 4 };
let total = box.a + box.b + m.reading;
total += 5;
total++;
const nonNull = 42;
const kept = nonNull ?? 99;
const maybeNum: number | undefined = total > 10 ? 7 : undefined;
const defaulted = maybeNum ?? 11;
const best = Math.max(total, defaulted);
const label: string = total > 20 ? "big" : "small";
const isBig = label === "big";
const classify = (n: number): string =>
    n === 0 ? "zero" :
    n === 1 ? "one" :
    n === 2 ? "two" :
    n === 3 ? "three" :
    n === 4 ? "four" :
    n === 5 ? "five" : "many";
const mixedPrim: (number | string | boolean)[] = [1, "a", true, 2];
const makeAdder = (k: number) => (x: number): number => x + k;
const add3 = makeAdder(3);
console.log(
    total,
    kept,
    defaulted,
    best,
    isBig,
    classify(0),
    classify(4),
    classify(9),
    mixedPrim.join("-"),
    add3(8),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "codegen-peepholes.ts",
    });
    assert.match(cpp, /struct env_\d+ \{/);
    assert.match(cpp, /std::string_view\("big"\)/);
    assert.match(cpp, /bbl::js::math_extreme<true>\(/);
    assert.match(cpp, /\.value_or\(11\.0\)/);
    assert.match(cpp, /bbl::ir::native_join\(/);
    return expectNodeOutput(t, "codegen-peepholes", cpp, source);
});

test("keeps variant arrays, lacked native struct fields, conditional/logical spreads, and optional-chain Set.add native and matches Node", (t) => {
    const source = `interface Entry {
    id: number;
    child?: { label: string };
}
function makeItems(): { v: number }[] {
    return [{ v: 10 }, { v: 20 }];
}
const mixed: (string | { v: number })[] = ["head", ...makeItems(), "tail"];
let mixOut = "";
for (const item of mixed) {
    if (typeof item === "string") mixOut += item + ":";
    else mixOut += item.v + ":";
}
const entries: Entry[] = [
    { id: 1 },
    { id: 2, child: { label: "ok" } },
];
const labels = entries.map((e) => e.id + "=" + (e.child ? e.child.label : "none"));

interface Config {
    base: number;
    extra?: number;
    tag?: string;
}
function buildConfig(flag: boolean, opt: { tag: string } | null): Config {
    return {
        base: 1,
        ...(flag ? { extra: 5 } : {}),
        ...(flag && { tag: "on" }),
        ...(opt ?? {}),
    };
}
const c1 = buildConfig(true, null);
const c2 = buildConfig(false, { tag: "custom" });
const c3 = buildConfig(false, null);

const maybeSet: Set<number> | null = new Set<number>();
maybeSet?.add(7);
const nullableSet: Set<number> | null = c1.base > 0 ? new Set<number>() : null;
nullableSet?.add(9);

console.log(
    mixOut,
    labels.join(","),
    c1.base,
    c1.extra ?? -1,
    c1.tag ?? "none",
    c2.base,
    c2.extra ?? -1,
    c2.tag ?? "none",
    c3.base,
    c3.extra ?? -1,
    c3.tag ?? "none",
    maybeSet.size,
    nullableSet?.size ?? -1,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "variant-arrays-lacked-spreads.ts",
    });
    assert.match(
        cpp,
        /bbl::js::Array<std::variant<std::string, bbl::js::Ref<native_\d+>>>/,
    );
    assert.doesNotMatch(cpp, /bbl::ir::make_object\(/);
    return expectNodeOutput(t, "variant-arrays-lacked-spreads", cpp, source);
});

test("emits void returns, sealed method dispatch, and native shift/unshift/reverse/concat/flatMap/reduce/Array.from/Object.freeze/new Map and matches Node", (t) => {
    const source = `class Counter {
    n = 0;
    add(k: number): void {
        this.n += k;
    }
    read(): number {
        return this.n;
    }
}
const counter = new Counter();
counter.add(5);
counter.add(7);

const nums = [1, 2, 3];
const shifted = nums.shift();
const newLen = nums.unshift(10, 20);
nums.reverse();
const combined = nums.concat([100], 200);
const expanded = [1, 2, 3].flatMap((x) => [x, x * 10]);
const sumL = expanded.reduce((acc, v, idx) => acc + v + idx, 0);
const sumR = [1, 2, 3].reduceRight((acc, v) => acc * 10 + v, 0);

const set = new Set<string>(["a", "b"]);
const fromSet = Array.from(set);
const fromSetMapped = Array.from(set, (s, i) => s + i);
const lut = new Map<string, number>([
    ["x", 11],
    ["y", 22],
]);
const mapKeys = Array.from(lut.keys());
const mapVals = Array.from(lut.values(), (v) => v * 2);

const frozenCfg = Object.freeze({ host: "local", port: 8080 });
const frozenArr = Object.freeze([3, 4, 5]);

console.log(
    counter.read(),
    shifted,
    newLen,
    nums.join(","),
    combined.join(","),
    expanded.join(","),
    sumL,
    sumR,
    fromSet.join(","),
    fromSetMapped.join(","),
    lut.get("x"),
    lut.get("y"),
    mapKeys.join(","),
    mapVals.join(","),
    frozenCfg.host,
    frozenCfg.port,
    frozenArr.length,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-array-map-freeze-void.ts",
    });
    assert.match(cpp, /void f\d+_Counter_add\(/);
    assert.match(cpp, /bbl::ir::native_shift/);
    assert.match(cpp, /bbl::ir::native_unshift\(/);
    assert.match(cpp, /bbl::ir::native_reverse\(/);
    assert.match(cpp, /bbl::js::array_append\(out, /);
    assert.match(cpp, /bbl::ir::native_reduce\(/);
    assert.match(cpp, /bbl::ir::native_reduce_right\(/);
    assert.match(cpp, /bbl::ir::native_from_range</);
    assert.match(cpp, /bbl::ir::native_from_projected</);
    assert.match(cpp, /bbl::js::Map<std::string, double>/);
    assert.doesNotMatch(cpp, /bbl::ir::object_freeze\(/);
    assert.doesNotMatch(cpp, /bbl::ir::array_flat_map\(/);
    assert.doesNotMatch(cpp, /bbl::ir::array_reduce\(/);
    return expectNodeOutput(t, "native-array-map-freeze-void", cpp, source);
});

test("holds multi-closure places as bbl::js::FunctionRef and keeps Promise callbacks native, matching Node", (t) => {
    const source = `interface Vec {
    x: number;
    y: number;
}
let scale = 2;
const opA = (v: Vec): number => v.x + v.y;
const opB = (v: Vec): number => (v.x - v.y) * scale;
const ops: ((v: Vec) => number)[] = [opA, opB];
const runner = { fn: ops[0]! };
const sameRef = runner.fn === opA;
const diffRef = opA === opB;
const pt: Vec = { x: 10, y: 3 };
const r1 = runner.fn(pt);
runner.fn = opB;
scale = 3;
const r2 = runner.fn(pt);

const state = { done: 0 };
const p = new Promise<number>((resolve) => {
    state.done += 1;
    resolve(40);
})
    .then((v) => v + state.done)
    .catch(() => -1)
    .finally(() => {
        state.done += 10;
    });

async function finish(): Promise<void> {
    const val = await p;
    console.log(sameRef, diffRef, r1, r2, val, state.done);
}
void finish();
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-function-ref-and-promises.ts",
    });
    assert.match(
        cpp,
        /bbl::js::FunctionRef<double\(bbl::js::Ref<native_\d+>\), callable_\d+>/,
    );
    assert.match(cpp, /bbl::ir::pending_promise\(\)/);
    assert.match(cpp, /bbl::ir::fulfill_promise\(/);
    assert.match(cpp, /bbl::ir::native_promise_then\(/);
    assert.match(cpp, /bbl::ir::native_promise_catch\(/);
    assert.match(cpp, /bbl::ir::native_promise_finally\(/);
    assert.doesNotMatch(cpp, /bbl::ir::construct_promise\(/);
    return expectNodeOutput(
        t,
        "native-function-ref-and-promises",
        cpp,
        source,
        {
            settled: true,
        },
    );
});

test("recursive callbacks passed their own array run without expanding an infinite signature", (t) => {
    const source = `type Step = (values: Step[][]) => number;
const first: Step = (values) => values.length;
const second: Step = (values) => values.length + 1;
const steps = [first, second];
for (const step of steps) console.log(step([steps]));`;
    const { cpp } = compileIrSource(source, { fileName: "callback-cycle.ts" });
    return expectNodeOutput(t, "callback-cycle", cpp, source);
});

test("escapes united multi-arity field closures called with omitted required arguments instead of unboxing undefined", (t) => {
    const source = `interface Updatable {
    tag: string;
    update: ((t: number) => void) | ((a: number, b: number) => void);
}
let acc = 0;
const oneArg = {
    tag: "one",
    update(t: number): void {
        acc += t;
    },
};
const twoArg = {
    tag: "two",
    update(a: number, b: number): void {
        acc += a * 10 + b;
    },
};
const items: Updatable[] = [oneArg, twoArg];
oneArg.update(2.5);
twoArg.update(3, 4);
console.log(items.length, acc);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "multi-arity-field-closures.ts",
    });
    assert.doesNotMatch(cpp, /bbl::ir::unbox<[^>]+>\(bbl::ir::Value\(\)\)/);
    return expectNodeOutput(t, "multi-arity-field-closures", cpp, source);
});

test("preserves JS semantics across FunctionRef lifetime, surplus args, native getters, sealed dispatch, array mutations, spreads, concat, and number variants", (t) => {
    const source = `// 1. FunctionRef self-reassignment mid-call must keep environment alive
let refCount = 0;
let step: () => void = () => {
    step = () => {
        refCount += 10;
    };
    refCount += 1;
};
step();
step();

// 2. reduceRight shrinking array mid-callback must not read out of bounds
const shrink = [1, 2, 3, 4, 5];
const rr = shrink.reduceRight((acc, x) => {
    shrink.pop();
    shrink.pop();
    return acc + x;
}, 0);

// 3. Array.from mutating source Array and Set mid-projection must not invalidate iterators
const growArr = [1, 2];
const fromArr = Array.from(growArr, (x) => {
    if (x > 0) growArr.push(-x);
    return x * 10;
});
const mutSet = new Set<number>([3, 4]);
const fromSet = Array.from(mutSet, (x) => {
    mutSet.delete(x);
    return x + 1;
});

// 4. unshift(...spread) on native array
const head = [4, 5];
const pre = [1, 2];
const newLen = head.unshift(...pre, 3);

// 5. concat with dynamic/union arg flattens arrays and widens variants cleanly
const baseNums = [1, 2];
const maybeArr: number | number[] = [3, 4];
const flatConcat = baseNums.concat(maybeArr);
interface Box {
    v: number;
}
const boxes: Box[] = [{ v: 7 }];
const widened: (Box | number)[] = boxes.concat(9 as Box | number);

// 6. Native class getter side effects preserve JS evaluation order in calls and compound assign
let total = 10;
class Counter {
    private n = 0;
    get next(): number {
        return this.n++;
    }
    get bump(): number {
        total += 100;
        return 5;
    }
}
const ctr = new Counter();
function pair(a: number, b: number): string {
    return a + ":" + b;
}
const pairOrder = pair(ctr.next, ctr.next);
total += ctr.bump;

// 7. FunctionRef and direct calls evaluate surplus arguments (including void) in order
let surplusLog = "";
function note(tag: string): void {
    surplusLog += tag;
}
type Binary = (a: number, b: number) => number;
const handlers: Binary[] = [(a) => a + 1, (a) => a * 2];
let side = 0;
const hRes = handlers[0]!(5, ++side);
const singleFn = (a: number) => a + 10;
const sRes = (singleFn as (a: number, b: void) => number)(2, note("X"));

// 8. void-returning call on left of ?? yields fallback
function noop(): void {}
const voidFallback = (noop() as unknown) ?? "ok";

// 9. Multi-closure call with tuple spread escapes cleanly instead of unboxing array
const add = (a: number, b?: number) => a + (b ?? 0);
const mul = (a: number, b?: number) => a * (b ?? 1);
const pickOp = side > 0 ? add : mul;
const tup: [number, number] = [2, 3];
const spreadRes = pickOp(...tup);

// 10. Variant arrays containing number stores include number in the variant
const mixed: (Box | string | number)[] = [{ v: 1 }, "hi", 42];
const mixedNum: (Box | number)[] = [{ v: 2 }, 99];

// 11. Sealed method must not miscompile when function is also called via Promise.then
class Circle {
    area(): number {
        return 1;
    }
}
class Square {
    area(): number {
        return 2;
    }
}
const areas: number[] = [];
function recordArea(shape: Circle | Square): void {
    areas.push(shape.area());
}
recordArea(new Circle());

// 12. Zero-env sealed closure call still checks nullish receiver
const runner = { run: () => 77 };
let nullishThrew = false;
const maybeRunner: typeof runner | undefined = side > 100 ? runner : undefined;
try {
    maybeRunner!.run();
} catch {
    nullishThrew = true;
}

Promise.resolve(new Square()).then(recordArea).then(() => {
    console.log(
        refCount,
        rr,
        fromArr.join(","),
        fromSet.join(","),
        newLen,
        head.join(","),
        flatConcat.join(","),
        widened.length,
        pairOrder,
        total,
        hRes,
        side,
        sRes,
        surplusLog,
        voidFallback,
        spreadRes,
        mixed.length,
        mixedNum.length,
        areas.join(","),
        nullishThrew,
    );
});
`;
    const { cpp } = compileIrSource(source, {
        fileName: "ir-soundness-audit.ts",
    });
    return expectNodeOutput(t, "ir-soundness-audit", cpp, source, {
        settled: true,
    });
});

test("keeps unchecked DOM element array ?? null and ?. reads dynamic instead of unboxing null/undefined handles", () => {
    const source = `export function run(buttons: HTMLButtonElement[], entries: { button: HTMLButtonElement }[]): (HTMLButtonElement | null | undefined)[] {
    const pick = (): HTMLButtonElement | null => buttons[buttons.length - 1] ?? null;
    const opt = entries[0]?.button;
    const direct = buttons[0] ?? null;
    return [pick(), opt, direct];
}
`;
    const { cpp } = compileIrSource(source, {
        fileName: "dom-handle-nullish-read.ts",
    });
    assert.doesNotMatch(
        cpp,
        /bbl::ir::unbox_engine<bbl::UiElementRef>\(bbl::ir::Value\((?:bbl::js::Null\{\})?\)/,
    );
});

test("speculative tagged-closure dispatch retains self-replacing closures and falls back cleanly", (t) => {
    const source = `interface Stepper {
    step(delta: number): number;
}
function makeSelfReplacing(seed: number, extraKey: string): Stepper {
    let n = seed;
    const obj: Record<string, unknown> = {
        step(delta: number): number {
            obj.step = (d: number) => -(d + 100);
            n += delta;
            return n;
        },
    };
    obj[extraKey] = 1;
    return obj as unknown as Stepper;
}
function invoke(s: Stepper, delta: number): number {
    return s.step(delta);
}
const key = ["ex", "tra"].join("");
const stepKey = ["st", "ep"].join("");
const a = makeSelfReplacing(1, key);
const fallback: Record<string, unknown> = {};
fallback[stepKey] = (delta: number): number => delta * 3;
const items: unknown[] = [a, fallback];
console.log(
    invoke(items[0] as Stepper, 4),
    invoke(items[0] as Stepper, 5),
    invoke(items[1] as Stepper, 7),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "speculative-self-replace.ts",
    });
    assert.match(cpp, /bbl::ir::resolve_method\(/);
    assert.match(cpp, /bbl::ir::calls_tagged_closure</);
    assert.match(cpp, /bbl::ir::call_resolved_method\(/);
    return expectNodeOutput(t, "speculative-self-replace", cpp, source);
});

test("reads a method before arguments that run code, then calls the typed body of the closure it read, as Node does", (t) => {
    const source = `interface Stepper {
    step(delta: number, extra: number): number;
}
const log: string[] = [];
let calls = 0;
function bump(label: string): number {
    log.push(label);
    return ++calls;
}
function fail(): number {
    log.push("fail");
    throw new Error("argument");
}
function makeStepper(seed: number, extraKey: string): Stepper {
    let n = seed;
    const obj: Record<string, unknown> = {
        step(delta: number, extra: number): number {
            n += delta * 100 + extra;
            return n;
        },
    };
    obj[extraKey] = 1;
    return obj as unknown as Stepper;
}
function replace(s: Stepper): number {
    (s as unknown as Record<string, unknown>).step = (delta: number, extra: number): number => -(delta * 100 + extra);
    return bump("replace");
}
function invoke(s: Stepper): number {
    return s.step(bump("first"), bump("second"));
}
function invokeReplacing(s: Stepper): number {
    return s.step(replace(s), bump("after"));
}
function invokeThrowing(s: Stepper): number {
    return s.step(bump("before"), fail());
}
function attempt(run: () => number): string {
    try {
        return String(run());
    } catch (error) {
        return error instanceof TypeError ? "TypeError" : (error as Error).message;
    }
}
const key = ["ex", "tra"].join("");
const stepKey = ["st", "ep"].join("");
const a = makeStepper(1, key);
const fallback: Record<string, unknown> = {};
fallback[stepKey] = (delta: number, extra: number): number => delta * 3 + extra;
const missing: Record<string, unknown> = {};
missing[key] = 1;
const items: unknown[] = [a, fallback, missing, null];
const results = [
    // The closure the site speculates on: its typed body, the arguments in order.
    attempt(() => invoke(items[0] as Stepper)),
    // An argument replaces the method: the one read before it is called.
    attempt(() => invokeReplacing(items[0] as Stepper)),
    // The replacement, and another object's function: the call of the method read.
    attempt(() => invoke(items[0] as Stepper)),
    attempt(() => invoke(items[1] as Stepper)),
    // An argument throws after the first ran: nothing is called.
    attempt(() => invokeThrowing(items[1] as Stepper)),
    // No method: the arguments run, then the call throws.
    attempt(() => invoke(items[2] as Stepper)),
    // No receiver: the read throws before any argument runs.
    attempt(() => invoke(items[3] as Stepper)),
];
console.log(results.join(" "), calls, log.join(","));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "speculative-read-first.ts",
    });
    // The receiver, the method read off it, each argument in order, then
    // the guarded typed body over the method read, else its call.
    assert.match(
        cpp,
        /const bbl::ir::Value&? (t\d+) = [^;]*; const bbl::ir::ResolvedMethod (t\d+) = bbl::ir::resolve_method\(\1, "step", [^;]*\); \[\[maybe_unused\]\] auto (t\d+) = f\d+_bump\([^;]*"first"[^;]*\); \[\[maybe_unused\]\] auto (t\d+) = f\d+_bump\([^;]*"second"[^;]*\); if \(\[\[maybe_unused\]\] auto (t\d+) = bbl::ir::calls_tagged_closure<(bbl::js::FunctionRef<double\(double, double\), callable_\d+>)>\(\2, function_tag\(std::type_identity<\6>\{\}\)\)\) return \(\*\5\.env\)\(\3, \4\); return bbl::ir::unbox<double>\(bbl::ir::call_resolved_method\(\2, \1, std::array<bbl::ir::Value, 2>\{bbl::ir::box\(\3\), bbl::ir::box\(\4\)\}\)\);/,
    );
    // No argument that runs code is spelled inside a branch or the fallback.
    assert.doesNotMatch(
        cpp,
        /calls_tagged_closure<[^\n]*\) return [^;]*f\d+_(?:bump|replace|fail)\(/,
    );
    return expectNodeOutput(t, "speculative-read-first", cpp, source);
});

test("D9 generic dynamic/boxing elimination passes preserve exact JS runtime semantics", (t) => {
    const source = `
// 1. TypedArray WeakMap/WeakSet native + boxed cross-boundary identity
const ta = new Float32Array([1, 2, 3]);
const wm = new WeakMap<object, number>();
const ws = new WeakSet<object>();
wm.set(ta, 99);
ws.add(ta);
const boxedTa: unknown = ta;
const crossGet = wm.get(boxedTa as object);
const crossHas = ws.has(boxedTa as object);

// 2. Frozen DictionarySite: pure read works, mutated frozen throws TypeError
const pureDict: Record<string, number> = {};
const frozenPure = Object.freeze(pureDict);
const pureDictRead = frozenPure["missing"];

const mutDict: Record<string, number> = {};
const frozenMut = Object.freeze(mutDict);
let freezeWriteThrew = false;
try {
    frozenMut["k"] = 1;
} catch {
    freezeWriteThrew = true;
}
let freezeDeleteThrew = false;
const delDict: Record<string, number> = {};
delDict["a"] = 5;
Object.freeze(delDict);
try {
    delete delDict["a"];
} catch {
    freezeDeleteThrew = true;
}

// 3. Literal vs class neverSet field elision
interface Opts {
    a: number;
    unused?: unknown;
}
const lit: Opts = { a: 7 };
class Box {
    a = 8;
    unused?: unknown;
}
const inst = new Box();
const litIn = "unused" in lit;
const instIn = "unused" in inst;

// 4. if/else-if hoisting & straight-line CSE with getter guard
let getterCalls = 0;
class GetterObj {
    get tag(): string {
        getterCalls += 1;
        return getterCalls === 2 ? "hit" : "miss";
    }
}
function testGetter(o: Record<string, unknown>): number {
    if (o.tag === "never") return 1;
    else if (o.tag === "hit") return 2;
    return 0;
}
const getterRes = testGetter(new GetterObj() as unknown as Record<string, unknown>);

function testPureCse(o: Record<string, unknown>): number {
    if (o.kind === "x") return 1;
    else if (o.kind === "y") return 2;
    const p = o.v;
    const q = o.v;
    return p === q ? 10 : 20;
}
const cseRes = testPureCse({ kind: "z", v: 42 });

// 5. optional<undefined, number> local propagation + NaN arithmetic/comparison
function testOptNum(idx: number): string {
    const arr = [10, 20];
    const x: number = arr[idx];
    const y: number = x;
    const added = y + 5;
    const cmp = y >= 0;
    const strConcat = (y as unknown as string) + "!";
    return [String(added), String(cmp), strConcat].join(":");
}
const optPresent = testOptNum(1);
const optMissing = testOptNum(5);

console.log(
    crossGet,
    crossHas,
    pureDictRead,
    freezeWriteThrew,
    freezeDeleteThrew,
    lit.unused,
    litIn,
    instIn,
    getterRes,
    getterCalls,
    cseRes,
    optPresent,
    optMissing,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "d9-runtime-parity.ts",
    });
    return expectNodeOutput(t, "d9-runtime-parity", cpp, source);
});

test("native-value dictionaries return undefined for missing keys across lookups, optional chains, property reads, and logical assignments", (t) => {
    const source = `
type TradeTable = Record<string, readonly string[]>;
const SCOPE = Object.freeze({
    constants: Object.freeze<TradeTable>({
        alpha: ["steward", "baker"],
    }),
});
function omitted(trades: readonly string[] | undefined): boolean {
    return trades !== undefined && trades.length > 0;
}
const GOODS: Record<string, { label: string }> = {
    bread: { label: "Loaf" },
};
function lookupGood(key: string): string {
    const item = GOODS[key];
    return item ? item.label : "none";
}
const BUCKETS: Record<string, string[]> = {
    a: ["x"],
};
function ensureBucket(key: string, item: string): number {
    const list = (BUCKETS[key] ??= []);
    list.push(item);
    return list.length;
}
const propHit = GOODS.bread;
const propMiss = GOODS.missing;
const andMiss = (BUCKETS["missing"] &&= ["y"]);
const andHit = (BUCKETS["a"] &&= ["replaced"]);
let assignTarget: string[] = ["init"];
const assignExprMiss = (assignTarget = BUCKETS["missing"]);
let nullishTarget: string[] | null = null;
const nullishExprMiss = (nullishTarget ??= BUCKETS["missing"]);
let orTarget: string[] | null = null;
const orExprMiss = (orTarget ||= BUCKETS["missing"]);
let nullableGood: { label: string } | null = null;
nullableGood = GOODS["missing"];
const nullableGoodMissing = nullableGood === undefined;
nullableGood = null;
const nullableGoodNull = nullableGood === null;
nullableGood = GOODS["bread"];
const nullableGoodHit = nullableGood ? nullableGood.label : "none";
let nullableBucket: string[] | null = null;
nullableBucket = BUCKETS["missing"];
const nullableBucketMissing = nullableBucket === undefined;
nullableBucket = null;
const nullableBucketNull = nullableBucket === null;
nullableBucket = BUCKETS["a"];
const nullableBucketHit = nullableBucket ? nullableBucket.join(",") : "none";
console.log(
    omitted(SCOPE.constants["alpha"]),
    omitted(SCOPE.constants["roamEpisodeSeconds"]),
    SCOPE.constants["alpha"]?.includes("baker") ?? false,
    SCOPE.constants["missing"]?.includes("baker") ?? false,
    lookupGood("bread"),
    lookupGood("missing"),
    propHit ? propHit.label : "none",
    propMiss ? propMiss.label : "none",
    ensureBucket("a", "y"),
    ensureBucket("b", "z"),
    BUCKETS["b"]?.join(",") ?? "none",
    andMiss === undefined,
    andHit?.join(",") ?? "none",
    assignExprMiss === undefined,
    nullishExprMiss === undefined,
    orExprMiss === undefined,
    nullableGoodMissing,
    nullableGoodNull,
    nullableGoodHit,
    nullableBucketMissing,
    nullableBucketNull,
    nullableBucketHit,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-dictionary-missing-keys.ts",
    });
    assert.match(cpp, /bbl::ir::record_find\(/);
    return expectNodeOutput(t, "native-dictionary-missing-keys", cpp, source);
});

test("D10 passes preserve JS runtime parity", async (t) => {
    const source = `
// 1. TypedArray length construction via static number (present, undefined->0, negative->RangeError)
function testTypedLen(idx: number): string {
    const sizes = [3, -2];
    const n: number = sizes[idx];
    try {
        const ta = new Float32Array(n);
        return "len:" + ta.length;
    } catch (e) {
        return "err:" + (e instanceof RangeError);
    }
}
const tlOk = testTypedLen(0);
const tlUndef = testTypedLen(5);
const tlNeg = testTypedLen(1);

// 2. Native Promise<T>.prototype.then / .catch / .finally
interface Item {
    label: string;
    value: number;
}
async function makeItem(fail: boolean): Promise<Item> {
    if (fail) throw new Error("boom");
    return { label: "ok", value: 21 };
}
async function makeNum(fail: boolean): Promise<number> {
    if (fail) throw new Error("num-boom");
    return 7;
}
const log: string[] = [];
async function runAsync(): Promise<void> {
await makeItem(false).then((it) => {
    log.push("then:" + it.label + ":" + it.value);
});
await makeItem(true).then(
    (it) => {
        log.push("unexpected:" + it.label);
    },
    (err) => {
        log.push("rej:" + (err instanceof Error ? err.message : String(err)));
    },
);
makeItem(true).catch((err) => {
    log.push("discard-catch:" + (err instanceof Error ? err.message : String(err)));
});
const caughtNum = await makeNum(false).catch(() => -1);
const caughtErrNum = await makeNum(true).catch(() => -1);
const finallyNum = await makeNum(false).finally(() => {
    log.push("finally-ran");
});
console.log(
    tlOk,
    tlUndef,
    tlNeg,
    caughtNum,
    caughtErrNum,
    finallyNum,
    log.join(";"),
    optHit,
    optMiss,
    spTrue,
    spFalse,
    cl1,
    cl2,
);
}

// 3. Compositional optional<undefined, P>, neverSet read, optional return
interface OptHolder {
    a: number;
    neverWritten?: number;
}
function fetchNum(arr: number[], i: number): number {
    return arr[i];
}
function testOptional(arr: number[], f32: Float32Array, idx: number, flag: boolean): string {
    const h: OptHolder = { a: 1 };
    const r1: number = fetchNum(arr, idx);
    const r2: number = flag ? arr[idx] : 99;
    const r3: number = f32[idx];
    const r4: number = flag ? (h.neverWritten as number) : 5;
    return [String(r1), String(r2), String(r3), String(r4)].join(",");
}
const f32Arr = new Float32Array([1.5, 2.5]);
const optHit = testOptional([10, 20], f32Arr, 1, true);
const optMiss = testOptional([10, 20], f32Arr, 5, true);

// 4. Native struct & dictionary spread into dynamic object literals + own-key parity
function testSpread(k: string, flag: boolean): string {
    const s = { "2": "two", x: "ex", "0": "zero" };
    const dict: Record<string, number> = {};
    dict["b"] = 2;
    dict["1"] = 1;
    dict["a"] = 3;
    const d1: Record<string, unknown> = { ...s, [k]: "added" };
    const d2: Record<string, unknown> = { ...dict, [k]: 99 };
    const optStruct = flag ? { a: 10, b: 20 } : { b: 30 };
    const d3: Record<string, unknown> = { ...optStruct, [k]: 1 };
    const explicitUndef = flag ? { a: undefined as number | undefined, b: 1 } : { b: 2 };
    const d4: Record<string, unknown> = { ...explicitUndef, [k]: 1 };
    return [
        Object.keys(d1).join(","),
        Object.keys(d2).join(","),
        String("a" in d3),
        String("a" in d4),
    ].join("|");
}
const spTrue = testSpread("z", true);
const spFalse = testSpread("z", false);

// 5. Callable FunctionRef vs unknown closure isolation
function testClosures(flag: boolean): number {
    const f1 = (x: number): number => x + 10;
    const f2 = (x: number): number => x * 3;
    const cb: (x: number) => number = flag ? f1 : f2;
    const u1 = (): number => 1;
    const u2 = (s: string): number => s.length;
    const boxed: unknown = flag ? u1 : u2;
    return cb(4) + (typeof boxed === "function" ? 1 : 0);
}
const cl1 = testClosures(true);
const cl2 = testClosures(false);

void runAsync();
`;
    const { cpp } = compileIrSource(source, {
        fileName: "d10-runtime-parity.ts",
    });
    return expectNodeOutput(t, "d10-runtime-parity", cpp, source, {
        settled: true,
    });
});

test("tuple-array non-null assertions and unchecked struct(absent:none) | null locals match Node", (t) => {
    const source = `
const TINTS: readonly (readonly [number, number])[] = [
    [1.5, 2.5],
    [3.5, 4.5],
];
function planAsserted(flag: boolean, idx: number): string {
    const tint = flag ? TINTS[idx]! : null;
    if (tint === null) return "null";
    if (tint === undefined) return "undef";
    return String(tint[0] + tint[1]);
}
function planUnchecked(flag: boolean, idx: number): string {
    const tint: readonly [number, number] | null = flag ? TINTS[idx] : null;
    if (tint === null) return "null";
    if (tint === undefined) return "undef";
    return String(tint[0] + tint[1]);
}
console.log(
    planAsserted(true, 0),
    planAsserted(false, 0),
    planUnchecked(true, 1),
    planUnchecked(true, 5),
    planUnchecked(false, 0),
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "tuple-array-nonnull-and-both-parity.ts",
    });
    return expectNodeOutput(
        t,
        "tuple-array-nonnull-and-both-parity",
        cpp,
        source,
    );
});

test("non-null struct array length growth, sparse writes, pop/shift/find/&&=/for-of holes, and nullable struct arrays match Node", (t) => {
    const source = `
interface Host {
    key: number;
    visible: boolean;
}
interface NullableItem {
    id: number;
}
const hosts: Host[] = [];
function sync(n: number): string {
    hosts.length = n;
    for (let i = 0; i < n; i++) {
        const host = hosts[i] ?? (hosts[i] = { key: 0, visible: false });
        host.key = (i + 1) * 10;
        host.visible = i % 2 === 0;
    }
    return hosts.map((h) => h.key + ":" + (h.visible ? "1" : "0")).join(",");
}
const first = sync(2);
const grown = sync(3);
const shrunk = sync(1);
const foundHit = hosts.find((h) => h.key === 10)?.key ?? -1;
const foundMiss = hosts.find((h) => h.key === 999)?.key ?? -1;

const sparse: Host[] = [];
sparse[2] = { key: 99, visible: true };
const sparse0 = sparse[0] === undefined ? "hole" : String(sparse[0].key);
const andAssign = (sparse[0] &&= { key: 5, visible: false });
const andAssignRes = andAssign === undefined ? "hole" : String(andAssign.key);
const loopSeen: string[] = [];
for (let h of sparse) {
    if (loopSeen.length === 99) h = sparse[5];
    loopSeen.push(h === undefined ? "hole" : String(h.key));
}
const shifted = sparse.shift();
const shiftRes = shifted === undefined ? "hole" : String(shifted.key);
sparse.length = 4;
const popped = sparse.pop();
const popRes = popped === undefined ? "hole" : String(popped.key);

const nullable: (NullableItem | null)[] = [];
nullable.push(null);
nullable.push({ id: 7 });
nullable.push(null);
function tag(item: NullableItem | null | undefined): string {
    if (item === null) return "null";
    if (item === undefined) return "undef";
    return String(item.id);
}
const n0 = tag(nullable[0]);
const n1 = tag(nullable[1]);
const n5 = tag(nullable[5]);
const nPop = tag(nullable.pop());
const nShift = tag(nullable.shift());
console.log(
    first,
    grown,
    shrunk,
    foundHit,
    foundMiss,
    sparse0,
    andAssignRes,
    loopSeen.join("/"),
    shiftRes,
    popRes,
    n0,
    n1,
    n5,
    nPop,
    nShift,
);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-array-holes-and-nulls-parity.ts",
    });
    return expectNodeOutput(
        t,
        "struct-array-holes-and-nulls-parity",
        cpp,
        source,
    );
});

test("variant holding FunctionRef and false preserves typeof and invocation parity with Node", (t) => {
    const source = `
function run(mode: number, bias: number): string {
    const add = (x: number): number => x + bias;
    const mul = (x: number): number => x * bias;
    const cb: ((x: number) => number) | false =
        mode === 0 ? false : mode === 1 ? add : mul;
    const kind = typeof cb;
    const isFn = typeof cb === "function";
    const value = typeof cb === "function" ? cb(10) : -1;
    return kind + ":" + String(isFn) + ":" + String(value);
}
console.log(run(0, 3), run(1, 3), run(2, 3));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "variant-function-ref-typeof-parity.ts",
    });
    assert.match(cpp, /bbl::js::FunctionRef<double\(double\), callable_\d+>/);
    assert.match(cpp, /bbl::ir::variant_type_of\(/);
    return expectNodeOutput(
        t,
        "variant-function-ref-typeof-parity",
        cpp,
        source,
    );
});

test("keeps a typed array native while a typed array views its buffer, as Node does", (t) => {
    const source = `
const hashFloats = new Float64Array(2);
const hashLanes = new Int32Array(hashFloats.buffer);
function hash(x: number, z: number): number {
    hashFloats[0] = x;
    hashFloats[1] = z;
    return (hashLanes[0]! ^ hashLanes[1]!) + (hashLanes[2]! ^ hashLanes[3]!);
}
function bits(): number {
    const f = new Float64Array(2);
    const i = new Int32Array(f.buffer);
    f[0] = 1.5;
    return i[0]! | i[1]!;
}
function ranges(): string {
    const f = new Float64Array(2);
    const high = new Uint8Array(f.buffer, 12, 4);
    const words = new Uint16Array(f.buffer, f.byteOffset + 8);
    high[3] = 0x40;
    high[2] = 0x08;
    return [f[1]!, f.length, f.byteLength, f.byteOffset, high.byteOffset, high.length, words.length, words[3]!].join(",");
}
console.log(bits(), hash(1.5, -2.25), hash(0, 0), ranges());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "typed-buffer-view.ts",
    });
    // The viewed arrays stay native: neither a dynamic element store nor a
    // dynamic buffer read.
    assert.doesNotMatch(cpp, /bbl::ir::set_element/);
    assert.doesNotMatch(cpp, /bbl::ir::native_typed_view</);
    assert.match(cpp, /bbl::js::TypedArray<double>>? g\w*_hashFloats\b/);
    assert.match(cpp, /bbl::js::TypedArray<std::int32_t>\([^;]*\.buffer\(\)\)/);
    assert.match(
        cpp,
        /bbl::js::TypedArray<std::uint8_t>\([^;]*\.buffer\(\), 12\.0, 4\.0\)/,
    );
    assert.match(
        cpp,
        /bbl::js::TypedArray<std::uint16_t>\([^;]*\.buffer\(\), [^;]*\)/,
    );
    return expectNodeOutput(t, "typed-buffer-view", cpp, source);
});

test("calls the typed body of a closure a dynamically held function value is, another function dynamically, as Node does", (t) => {
    const source = `
type Op = (x: number) => number;
function scale(k: number): unknown {
    return (x: number): number => x * k;
}
function apply(fn: unknown, x: number): number {
    return (fn as Op)(x) + 1;
}
let calls = 0;
function bump(): number {
    return ++calls;
}
function biased(fn: unknown, x: number): number {
    return (fn as (x: number, extra: number) => number)(x, bump());
}
function receiver(fn: unknown): string {
    return (fn as () => string)();
}
let total = 0;
const ops: unknown[] = [Math.abs];
ops.push((x: number): number => x - 100);
for (let i = 0; i < 4; i++) ops.push(scale(i));
ops.forEach((fn, i) => { total += apply(fn, i - 7); });
const withDefault = (x: number, bias = 10): number => x + bias;
const biasable: unknown[] = [withDefault, Math.abs];
for (const fn of biasable) total += biased(fn, -3);
const self = function (this: unknown): string {
    return typeof this;
};
const receivers: unknown[] = [self, () => "arrow"];
console.log(total, calls, receivers.map(receiver).join());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "speculative-value-call.ts",
    });
    // The closures the parameter may hold share a signature: the call of
    // their reference, the number passed and returned unboxed.
    assert.match(
        cpp,
        /\[&\]\(const bbl::ir::Value& (t\d+)\) -> double \{ if \(\[\[maybe_unused\]\] auto (t\d+) = bbl::ir::calls_tagged_closure<(bbl::js::FunctionRef<double\(double\), callable_\d+>)>\(\1, function_tag\(std::type_identity<\3>\{\}\)\)\) return \(\*\2\.env\)\(l\d+_x\);/,
    );
    // Another function (`Math.abs`): the dynamic call, its result unboxed.
    assert.match(
        cpp,
        /return bbl::ir::unbox<double>\(bbl::ir::call\(t\d+, bbl::ir::Value\(\), std::array<bbl::ir::Value, 1>\{bbl::ir::box\(l\d+_x\)\}\)\); \}\(l\d+_fn\)/,
    );
    // A defaulted parameter takes the argument present; a function reading
    // `this` takes undefined, as the dynamic call gives it.
    assert.match(
        cpp,
        /calls_tagged_closure<env_\d+>\(t\d+, &f\d+_withDefault_tag\)\) return f\d+_withDefault\(l\d+_x, std::optional<double>\(f\d+_bump\(\)\)\);/,
    );
    assert.match(
        cpp,
        /calls_tagged_closure<env_\d+>\(t\d+, &f\d+_self_tag\)\) return f\d+_self\(bbl::ir::Value\(\)\);/,
    );
    return expectNodeOutput(t, "speculative-value-call", cpp, source);
});

test("holds as numbers a list whose absent values a default replaces or the program asserts away", () => {
    const { cpp } = compileIrSource(
        `const lanes = (gain?: number, offset?: readonly number[]): number[] => [gain ?? 1, offset?.[0] ?? 0, gain || 2];
const run = lanes(undefined, [3]);
const copy: number[] = [run[0]!, ...run];
console.log(copy.join());
`,
        { fileName: "defaulted-elements.ts" },
    );
    assert.doesNotMatch(cpp, /js::Array<std::(?:optional|variant)</);
});

test("holds as numbers an untyped array filled as it is made, and those that share its place", () => {
    const { cpp } = compileIrSource(
        `interface Uniform { name: string; value?: number | readonly number[] }
const uniforms: Uniform[] = [
    { name: "matrix", value: new Array(16).fill(0) },
    { name: "tint", value: [1, 0.5, 0.25] },
];
for (const { name, value } of uniforms)
    console.log(name, typeof value === "object" ? value.length : value);
`,
        { fileName: "untyped-fill.ts" },
    );
    assert.match(
        cpp,
        /js::Array<double>\(bbl::js::array_length_value\(16\.0\)\)/,
    );
    assert.doesNotMatch(cpp, /js::Array<std::(?:optional|variant)</);
});

test("holds natively a typed array that unknown places hold too, one object to every holder, as Node does", (t) => {
    const source = `
function poke(value: unknown): void {
    (value as Float32Array)[2] = 42;
}
function build(count: number, sink: unknown[]): Float32Array {
    const data = new Float32Array(count);
    const bytes = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
        data[i] = i * 0.5;
        bytes[i] = i * 100;
    }
    const holder: Record<string, unknown> = {};
    holder[["da", "ta"].join("")] = data;
    sink.push(holder, data, bytes);
    poke(holder["data"]);
    data[count] = 5;
    bytes[1]++;
    let sum = 0;
    for (let i = 0; i < count; i++) sum += data[i]! + bytes[i]!;
    sink.push(sum, data[count] === undefined);
    return data;
}
const sink: unknown[] = [];
const made = build(4, sink);
const held = (sink[0] as Record<string, unknown>)["data"] as Float32Array;
held[1] = 9;
console.log(made === held, made === sink[1], made[1], made[2], (sink[2] as Uint8Array)[3], sink[3], sink[4]);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "typed-value-handle.ts",
    });
    // Only the dynamic object and the unknown list hold them boxed.
    assert.match(cpp, /bbl::js::TypedArray<float> l\d+_data = /);
    assert.match(cpp, /bbl::js::TypedArray<std::uint8_t> l\d+_bytes = /);
    assert.match(
        cpp,
        /bbl::js::typed_array_write\(l\d+_data, t\d+, \(l\d+_i \* 0\.5\)\);/,
    );
    assert.match(
        cpp,
        /bbl::js::typed_array_write\(l\d+_bytes, t\d+, \(l\d+_i \* 100\.0\)\);/,
    );
    // The dynamic object may lack the property: the parameter may be undefined.
    assert.match(
        cpp,
        /auto (t\d+) = bbl::ir::present_optional\(l\d+_value, [^;]*; [^;]*; bbl::js::typed_array_write\(\1, t\d+, 42\.0\);/,
    );
    assert.match(cpp, /array_push_values\([^;]*box_native\(l\d+_data\)/);
    return expectNodeOutput(t, "typed-value-handle", cpp, source);
});

test("loops over a native array a binding keeps by reference, a captured one its closure only reads taken by reference, as Node does", (t) => {
    const source = `
function total(values: number[]): () => number {
    return () => {
        let sum = 0;
        for (const v of values) sum += v;
        return sum;
    };
}
function grower(values: number[]): () => number {
    return () => {
        let sum = 0;
        for (const v of values) {
            if (v === 1 && values.length < 6) values.push(9);
            sum += v;
        }
        return sum;
    };
}
function swapped(values: number[]): number {
    let current = values;
    let sum = 0;
    for (const v of current) {
        sum += v;
        if (v === 2) current = [100];
    }
    return sum + current.length;
}
async function waited(values: number[]): Promise<number> {
    let sum = 0;
    for (const v of values) sum += await Promise.resolve(v);
    return sum;
}
const xs = [1, 2, 3];
const sum = total(xs);
const grow = grower(xs);
xs.push(4);
console.log(sum(), grow(), sum(), swapped(xs));
waited(xs).then((n) => console.log(n));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "for-of-array-binding.ts",
    });
    // A closure that only loops over its captured array takes it by
    // reference, and the loop holds that binding by reference.
    assert.match(
        cpp,
        /double f\d+_anonymous\(\[\[maybe_unused\]\] const bbl::js::Array<double>& (l\d+_values)\) \{\s+\[\[maybe_unused\]\] double l\d+_sum = 0\.0;\s+\{\s+const auto& t\d+ = \1;/,
    );
    // One that pushes takes its own handle; its binding still keeps its
    // value, so the loop sees the growth through it.
    assert.match(
        cpp,
        /double f\d+_anonymous\(\[\[maybe_unused\]\] bbl::js::Array<double> (l\d+_values)\) \{\s+\[\[maybe_unused\]\] double l\d+_sum = 0\.0;\s+\{\s+const auto& t\d+ = \1;/,
    );
    // A reassigned binding, and a loop that awaits, keep a handle of their own.
    assert.match(cpp, /const auto t\d+ = bbl::ir::read_now\(l\d+_current\);/);
    assert.match(
        cpp,
        /f\d+_waited_async\(\[\[maybe_unused\]\] bbl::js::Array<double> (l\d+_values)\) \{\s+\[\[maybe_unused\]\] double l\d+_sum = 0\.0;\s+\{\s+const auto t\d+ = \1;/,
    );
    return expectNodeOutput(t, "for-of-array-binding", cpp, source, {
        settled: true,
    });
});

test("evaluates once an argument a dispatch target omits, for function values and closed methods of differing arity, as Node does", (t) => {
    const source = `
let calls = 0;
function bump(): number {
    return ++calls;
}
function pick(two: boolean): unknown {
    if (two) return (x: number, y: number): number => x + y;
    return (x: number): number => x + 1;
}
function apply(fn: unknown, x: number): number {
    return (fn as (x: number, y: number) => number)(x, bump());
}
interface Op {
    run(x: number, y: number): number;
}
class Inc implements Op {
    run(x: number): number {
        return x + 1;
    }
}
class Add implements Op {
    run(x: number, y: number): number {
        return x + y;
    }
}
function run(op: Op, x: number): number {
    return op.run(x, bump());
}
const fns: unknown[] = [pick(false), pick(true), Math.abs];
const one = apply(fns[0], 10);
const afterOne = calls;
const two = apply(fns[1], 10);
const other = apply(fns[2], -5);
const ops: Op[] = [new Inc(), new Add()];
const inc = run(ops[0]!, 20);
const afterInc = calls;
console.log(one, afterOne, two, other, inc, afterInc, run(ops[1]!, 20), calls);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "dispatch-omitted-argument.ts",
    });
    // The closures' one signature takes both arguments; a closed set of
    // methods, one taking fewer parameters, evaluates the second one before
    // the dispatch, for every branch.
    assert.match(
        cpp,
        /auto (t\d+) = bbl::ir::calls_tagged_closure<(bbl::js::FunctionRef<double\(double, double\), callable_\d+>)>\(t\d+, function_tag\(std::type_identity<\2>\{\}\)\)\) return \(\*\1\.env\)\(l\d+_x, f\d+_bump\(\)\);/,
    );
    assert.match(
        cpp,
        /auto (t\d+) = f\d+_bump\(\);\s+return std::visit\([^;]*;[^;]*f\d+_Inc_run\(object, l\d+_x\);[^;]*;?[^;]*f\d+_Add_run\(object, l\d+_x, \1\)/,
    );
    assert.doesNotMatch(cpp, /_anonymous\([^;]*f\d+_bump\(\)/);
    return expectNodeOutput(t, "dispatch-omitted-argument", cpp, source);
});

test("awaits the argument of a function value's call before its dispatch, in a loop's test too, as Node does", (t) => {
    const source = `
function pick(two: boolean): unknown {
    if (two) return (x: number): number => x * 2;
    return (x: number): number => x + 1;
}
let served = 0;
async function next(): Promise<number> {
    return ++served;
}
async function rounds(fn: unknown): Promise<number> {
    let count = 0;
    while ((fn as (x: number) => number)(await next()) < 8) count++;
    return count + (fn as (x: number) => number)(await next());
}
const fns: unknown[] = [pick(false), pick(true), Math.abs];
rounds(fns[0]).then((n) => console.log(n, served));
rounds(fns[1]).then((n) => console.log(n, served));
rounds(fns[2]).then((n) => console.log(n, served));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "speculative-value-call-await.ts",
    });
    // A loop's test awaits at the start of its body: no dispatch lambda
    // holds the co_await.
    assert.match(
        cpp,
        /for \(; true; \) \{\s*\[\[maybe_unused\]\] double l\d+___await_\d+ = \(co_await f\d+_next_async\(\)\);/,
    );
    assert.doesNotMatch(cpp, /calls_tagged_closure[^\n]*co_await/);
    // An await a statement holds leaves the call its guarded dispatch.
    assert.match(
        cpp,
        /double (l\d+___await_\d+) = \(co_await f\d+_next_async\(\)\);[\s\S]*?auto (t\d+) = bbl::ir::calls_tagged_closure<[^\n]*\) return \(\*\2\.env\)\(\1\);/,
    );
    return expectNodeOutput(t, "speculative-value-call-await", cpp, source, {
        settled: true,
    });
});

test("copies the captures of a native closure called through a place its body replaces, a looped array kept alive, as Node does", (t) => {
    const source = `
let onStep: () => void = () => {};
function makeReader(xs: number[]): () => number {
    return () => {
        let sum = 0;
        for (const x of xs) {
            sum += x;
            onStep();
        }
        return sum;
    };
}
function makeListed(xs: number[]): () => number {
    return () => {
        let sum = 0;
        for (const x of xs) {
            sum += x;
            onStep();
        }
        return sum;
    };
}
interface Holder {
    cb: () => number;
}
function stable(): number {
    const reader = makeReader([100, 200]);
    return reader();
}
let cb = makeReader([1, 2, 3]);
const holder: Holder = { cb: makeReader([4, 5, 6]) };
const cbs = [makeListed([7, 8, 9])];
let steps = 0;
onStep = (): void => {
    steps++;
    if (steps > 12) return;
    cb = makeReader([10 * steps, 20, 30]);
    holder.cb = makeReader([40, 50 * steps, 60]);
    for (let i = 0; i < 8; i++) cbs.push(makeListed([steps, i, 70]));
};
const first = cb();
const held = holder.cb();
const listed = cbs[0]!();
console.log(first, held, listed, cb(), holder.cb(), cbs[1]!(), cbs.length, steps, stable());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "closure-capture-alias.ts",
    });
    // The closure only loops over its array: it takes it by reference and
    // its loop binds that reference.
    assert.match(
        cpp,
        /double (f\d+)_anonymous\(\[\[maybe_unused\]\] const bbl::js::Array<double>& (l\d+_xs)\) \{\s+\[\[maybe_unused\]\] double l\d+_sum = 0\.0;\s+\{\s+const auto& t\d+ = \2;/,
    );
    // Called through a global or a field, which its body reassigns, it
    // takes a copy of the capture; through a local nothing else writes,
    // the capture itself.
    assert.match(
        cpp,
        /f\d+_anonymous\(bbl::js::Array<double>\(g\d+_cb\.ref\("cb"\)\.c0\)\)/,
    );
    assert.match(
        cpp,
        /f\d+_anonymous\(bbl::js::Array<double>\(g\d+_holder\.ref\("holder"\)->f0_cb\.c0\)\)/,
    );
    assert.match(cpp, /return f\d+_anonymous\(l\d+_reader\.c0\);/);
    assert.doesNotMatch(cpp, /_anonymous\(g\d+_\w+[^,()]*\.c0\)/);
    return expectNodeOutput(t, "closure-capture-alias", cpp, source);
});

test("calls a private field, getter or method behind an optional link, as Node does", (t) => {
    const source = `class Machine {
    #step: ((by: number) => number) | undefined;
    #count = 0;
    get #current(): (() => number) | undefined { return this.#count > 2 ? () => this.#count : undefined; }
    #log(text: string): string { return text + this.#count; }
    start(): void { this.#step = (by) => (this.#count += by); }
    stop(): void { this.#step = undefined; }
    run(other: Machine | undefined, seen: string[]): string {
        const argument = (): number => { seen.push("evaluated"); return 2; };
        return [this.#step?.(argument()), this.#current?.(), other?.#step?.(argument()), other?.#log("o"), this.#log?.("t")].join();
    }
}
const machine = new Machine(), other = new Machine(), seen: string[] = [];
console.log(machine.run(undefined, seen), seen.length);
machine.start();
other.start();
console.log(machine.run(other, seen), seen.length);
console.log(machine.run(other, seen), seen.length);
other.stop();
console.log(machine.run(other, seen), seen.length);`;
    const { cpp } = compileIrSource(source, {
        fileName: "private-optional-calls.ts",
    });
    return expectNodeOutput(t, "private-optional-calls", cpp, source);
});

test("passes a closure's captures by reference, a closure its body replaces copied once, as Node does", (t) => {
    const source = `interface Item { x: number; name: string }
let version = 0;
function makeLookup(count: number) {
    const items: Item[] = [];
    const cache = new Map<string, Item>();
    for (let i = 0; i < count; i++) items.push({ x: i, name: "n" + i });
    const keyOf = (index: number): string => items[index]?.name ?? "none";
    const entryAt = (index: number): Item | undefined => {
        const key = keyOf(index);
        const known = cache.get(key);
        if (known) return known;
        const item = items[index];
        if (item) cache.set(key, item);
        version++;
        return item;
    };
    const xAt = (index: number): number | undefined => entryAt(index)?.x;
    const grow = (index: number): void => {
        items.push({ x: index * 10, name: "g" + index });
        cache.clear();
    };
    return { xAt, grow, size: () => cache.size };
}
const lookup = makeLookup(3);
console.log(lookup.xAt(1), lookup.xAt(9), lookup.size());
lookup.grow(3);
console.log(lookup.xAt(3), lookup.xAt(1), lookup.size(), version);

function makeNext(names: string[], label: string): (index: number) => Item | undefined {
    return (index) => {
        next = makeNext(["other"], "replaced");
        const name = names[index];
        return name === undefined ? undefined : { x: names.length, name: name + label };
    };
}
let next = makeNext(["a", "b"], "-first");
const replacedAt = (index: number): string | undefined => next(index)?.name;
console.log(replacedAt(1), replacedAt(0), replacedAt(1));`;
    const { cpp } = compileIrSource(source, {
        fileName: "closure-kept-captures.ts",
    });
    assert.match(
        cpp,
        /f\d+_xAt\([^\n]*\{\n(?: *\{\n)?[^\n]*= f\d+_entryAt\((l\d+_entryAt)\.c0, \1\.c1, \1\.c2, l\d+_index\);/,
    );
    assert.match(
        cpp,
        /auto (t\d+) = g\d+_next\.ref\("next"\); [^\n]*= f\d+_anonymous\(\1\.c0, \1\.c1, l\d+_index\);/,
    );
    return expectNodeOutput(t, "closure-kept-captures", cpp, source);
});

test("returns a new object literal by value to the callers that only read its fields, as Node does", (t) => {
    const source = `interface Hit { d2: number; t: number; x: number; z: number }
function segmentDistance2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): Hit {
    const dx = bx - ax, dz = bz - az;
    const length2 = dx * dx + dz * dz;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / length2)) : 0;
    const x = ax + dx * t, z = az + dz * t;
    return { d2: (px - x) ** 2 + (pz - z) ** 2, t, x, z };
}
function nearest(points: number[], px: number, pz: number): string {
    let best = Infinity, at = -1, along = 0;
    for (let i = 0; i + 3 < points.length; i += 2) {
        const { d2, t } = segmentDistance2(px, pz, points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!);
        if (d2 < best) { best = d2; at = i / 2; along = t; }
    }
    return at + ":" + best.toFixed(3) + ":" + along.toFixed(3);
}
function projected(px: number, pz: number): number {
    const hit = segmentDistance2(px, pz, 0, 0, 10, 0);
    hit.x += hit.t;
    return hit.x + hit.z + segmentDistance2(px, pz, 0, 0, 0, 10).d2;
}
console.log(nearest([0, 0, 4, 0, 4, 4, 0, 4], 3, 1), projected(2, 5));`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-by-value.ts",
    });
    // The body returns its struct by value. The function a value or an
    // escaping call would take allocates through it: nothing here calls it.
    assert.match(cpp, /\nnative_\d+ f\d+_segmentDistance2_struct\(/);
    assert.match(cpp, /return native_\d+\{\.f0_d2 = /);
    assert.match(
        cpp,
        /return bbl::js::make_ref<native_\d+>\(f\d+_segmentDistance2_struct\(/,
    );
    assert.equal(cpp.match(/make_ref<native_\d+>/g)?.length, 1);
    assert.equal(cpp.match(/f\d+_segmentDistance2\(/g)?.length, 2);
    // A destructured result, a local and a field read at once hold the struct itself.
    for (const name of ["tmp", "hit"])
        assert.match(
            cpp,
            new RegExp(
                `native_(\\d+) (l\\d+_${name})_struct = [^\\n]*f\\d+_segmentDistance2_struct\\([^\\n]*;\\s+\\[\\[maybe_unused\\]\\] native_\\1\\* const \\2 = &\\2_struct;`,
            ),
        );
    assert.match(cpp, /f\d+_segmentDistance2_struct\([^;]*\)\.f0_d2/);
    return expectNodeOutput(t, "struct-by-value", cpp, source);
});

test("holds an object literal only its function's field reads and stores reach on the stack, as Node does", (t) => {
    const source = `function centroid(values: number[]): string {
    const sum = { x: 0, y: 0, count: 0 };
    for (let i = 0; i + 1 < values.length; i += 2) {
        const point = { x: values[i]!, y: values[i + 1]! };
        sum.x += point.x;
        sum.y += point.y;
        sum.count++;
    }
    const label = { text: "c", parts: [sum.x / sum.count, sum.y / sum.count] };
    label.text += "=";
    label.parts.push(sum.count);
    return label.text + label.parts.join(",");
}
console.log(centroid([1, 2, 3, 4, 5, 9]), centroid([]));`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-on-stack.ts",
    });
    assert.doesNotMatch(cpp, /make_ref<native_/);
    for (const name of ["sum", "point", "label"])
        assert.match(
            cpp,
            new RegExp(
                `native_(\\d+) (l\\d+_${name})_struct = native_\\1\\{[^;]*\\};\\s+\\[\\[maybe_unused\\]\\] native_\\1\\* const \\2 = &\\2_struct;`,
            ),
        );
    assert.match(cpp, /l\d+_sum->f2_count\b/);
    return expectNodeOutput(t, "struct-on-stack", cpp, source);
});

test("keeps an object another holder, a comparison, a call or a closure can reach one allocated object, as Node does", (t) => {
    const source = `interface P { x: number; y: number }
function makeStored(x: number, y: number): P { return { x, y }; }
function makeCompared(x: number, y: number): P { return { x, y }; }
function makeDynamic(x: number, y: number): P { return { x, y }; }
function makeShared(x: number, y: number): P { return { x, y }; }
function grow(p: P): void { p.x *= 10; }
function inArray(): string {
    const list: P[] = [];
    const stored = makeStored(1, 2);
    list.push(stored);
    stored.x = 5;
    return list[0]!.x + ":" + (list[0] === stored);
}
function inMap(): number {
    const keyed = { x: 1, y: 2 };
    const map = new Map<string, P>();
    map.set("k", keyed);
    keyed.x = 4;
    return map.get("k")!.x;
}
function inObject(): number {
    const inner = { x: 1, y: 2 };
    const holder = { inner };
    holder.inner.x = 9;
    return inner.x;
}
function inUnknowns(): number {
    const boxed = { x: 1, y: 2 };
    const all: unknown[] = [boxed];
    boxed.y = 3;
    return all.length + (all[0] as P).y;
}
function dynamic(): string {
    const loose = makeDynamic(1, 2);
    loose.y = 6;
    return JSON.stringify(loose) + Object.keys(loose).join("");
}
function identity(): string {
    const compared = makeCompared(1, 2);
    const other = makeCompared(1, 2);
    const twin = compared;
    return (compared === twin) + ":" + (compared === other) + ":" + (compared !== other);
}
function alias(): number {
    const aliased = { x: 1, y: 2 };
    const second = aliased;
    second.x = 7;
    return aliased.x;
}
function closure(): number {
    const captured = { x: 1, y: 2 };
    const bump = (): void => { captured.x++; };
    bump();
    bump();
    return captured.x;
}
function argument(): number {
    const passed = { x: 1, y: 2 };
    grow(passed);
    return passed.x;
}
function result(): P {
    const returned = { x: 1, y: 2 };
    returned.y = 9;
    return returned;
}
function rebound(flag: boolean): number {
    let reassigned = makeShared(1, 2);
    if (flag) reassigned = makeShared(3, 4);
    return reassigned.x;
}
function nullable(flag: boolean): P | null {
    return flag ? { x: 1, y: 2 } : null;
}
function guarded(log: string[]): P {
    try { return { x: 1, y: 2 }; } finally { log.push("done"); }
}
function absent(flag: boolean): number {
    const maybe = nullable(flag);
    const settled = guarded([]);
    return (maybe?.x ?? -1) + settled.y;
}
const factory: (x: number, y: number) => P = makeShared;
function firstClass(): number {
    const made = factory(3, 4);
    return made.x + made.y;
}
export function exported(): P { return makeShared(8, 9); }
const held = exported();
held.x++;
console.log(inArray(), inMap(), inObject(), inUnknowns(), dynamic(), identity(), alias(), closure(), argument(), result().y, rebound(true), absent(true), absent(false), firstClass(), held.x, exported().x);`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-escapes.ts",
    });
    // No call takes a struct by value: every result escapes its caller.
    assert.doesNotMatch(cpp, /f\d+_\w+_struct\(/);
    // An array, a map, a field, a list of unknowns, a comparison, an alias,
    // a closure, an argument, a result, a reassignment, a result that may
    // be null, one a finally block completes and one a function value
    // gives: each local holds a reference.
    for (const name of [
        "stored",
        "keyed",
        "inner",
        "boxed",
        "compared",
        "other",
        "twin",
        "aliased",
        "second",
        "captured",
        "passed",
        "returned",
        "reassigned",
        "maybe",
        "settled",
        "made",
    ])
        assert.match(
            cpp,
            new RegExp(`bbl::js::Ref<native_\\d+> l\\d+_${name} = `),
        );
    for (const name of ["keyed", "inner", "boxed", "aliased", "captured"])
        assert.match(
            cpp,
            new RegExp(
                `l\\d+_${name} = bbl::js::make_ref<native_(\\d+)>\\(native_\\1\\{`,
            ),
        );
    // One JSON and Object.keys read stays native.
    assert.match(cpp, /Ref<native_\d+> l\d+_loose = f\d+_makeDynamic\(/);
    // The holder of a reference is itself only read: its field aliases the object.
    assert.match(
        cpp,
        /native_\d+ l\d+_holder_struct = native_\d+\{\.f0_inner = l\d+_inner\};/,
    );
    return expectNodeOutput(t, "struct-escapes", cpp, source);
});

test("decides each call of a function returning a new object literal on its own, its arguments and its throw in order, as Node does", (t) => {
    const source = `interface P { x: number; y: number }
function make(x: number, y: number): P { return { x, y }; }
function mixed(): string {
    const kept: P[] = [];
    const a = make(1, 2);
    kept.push(a);
    const b = make(3, 4);
    b.x += a.x;
    a.y = b.x;
    return kept[0]!.y + ":" + (kept[0] === a) + ":" + b.x + ":" + make(5, 6).y;
}
function thrower(n: number): P {
    if (n > 2) throw new Error("too many " + n);
    return { x: n, y: step("y" + n) };
}
const order: string[] = [];
function step(name: string): number { order.push(name); return order.length; }
function ordered(): string {
    let total = 0;
    try {
        for (let n = 1; n < 5; n++) {
            const p = thrower(step("n" + n));
            total += p.x + p.y;
        }
    } catch (error) {
        return total + ":" + String(error) + ":" + order.join(",");
    }
    return "none";
}
console.log(mixed(), ordered());`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-call-sites.ts",
    });
    // The result an array holds is the allocated object; the others are
    // structs of their caller.
    assert.match(
        cpp,
        /bbl::js::Ref<native_\d+> l\d+_a = f\d+_make\(1\.0, 2\.0\);/,
    );
    assert.match(
        cpp,
        /native_\d+ l\d+_b_struct = f\d+_make_struct\(3\.0, 4\.0\);/,
    );
    assert.match(cpp, /f\d+_make_struct\(5\.0, 6\.0\)\.f1_y/);
    assert.match(cpp, /native_\d+ l\d+_p_struct = f\d+_thrower_struct\(/);
    return expectNodeOutput(t, "struct-call-sites", cpp, source);
});

test("keeps the reference of a function whose body may end without a return, as Node does", (t) => {
    const source = `interface Hit { x: number; y: number }
function maybeHit(ok: boolean): Hit | undefined {
    if (ok) return { x: 1, y: 2 };
}
function sureHit(ok: boolean): Hit {
    if (ok) return { x: 3, y: 4 };
    else return { x: 5, y: 6 };
}
function read(): number {
    const maybe = maybeHit(true)!;
    const sure = sureHit(false);
    return maybe.x + maybeHit(true)!.y + sure.x + sureHit(true).y;
}
console.log(read());`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-fall-through.ts",
    });
    // The end of `maybeHit` gives undefined, which no struct by value
    // holds: it has no such body, and its calls hold its reference.
    assert.doesNotMatch(cpp, /f\d+_maybeHit_struct\(/);
    assert.match(
        cpp,
        /bbl::js::Ref<native_\d+> l\d+_maybe = f\d+_maybeHit\(true\);/,
    );
    assert.match(cpp, /f\d+_maybeHit\(true\)->f1_y/);
    // Every path of `sureHit` returns a literal.
    assert.match(
        cpp,
        /native_\d+ l\d+_sure_struct = f\d+_sureHit_struct\(false\);/,
    );
    assert.match(cpp, /f\d+_sureHit_struct\(true\)\.f1_y/);
    return expectNodeOutput(t, "struct-fall-through", cpp, source);
});

test("reads the fields of a struct on the stack as its own, whatever engine object its type names, as Node does", (t) => {
    const source = `function area(): number {
    const bitmap = { width: 10, height: 20 } as unknown as ImageBitmap;
    return bitmap.width * bitmap.height;
}
console.log(area());`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-on-stack-typed.ts",
    });
    assert.match(
        cpp,
        /native_(\d+) (l\d+_bitmap)_struct = native_\1\{\.f0_width = 10\.0, \.f1_height = 20\.0\};\s+\[\[maybe_unused\]\] native_\1\* const \2 = &\2_struct;/,
    );
    // No image bitmap is read off the struct, and none is boxed for it.
    assert.match(
        cpp,
        /return \(l\d+_bitmap->f0_width \* l\d+_bitmap->f1_height\);/,
    );
    assert.doesNotMatch(cpp, /bbl::ir::image_bitmap\(/);
    return expectNodeOutput(t, "struct-on-stack-typed", cpp, source);
});

test("declares the code-unit index of a string local in closures that capture and index it, as Node does", (t) => {
    const source = `function codes(text: string): () => number {
    const s = text + "!";
    let sum = 0;
    for (let i = 0; i < s.length; i++) sum += s[i] === "a" ? 1 : 0;
    return () => {
        let inner = sum;
        for (let i = 0; i < s.length; i++) inner += s[i] === "b" ? 1 : 0;
        return inner;
    };
}
function innerOnly(text: string): () => number {
    const s = text + "?";
    return () => {
        let count = 0;
        for (let i = 0; i < s.length; i++) count += s[i] === "x" ? 1 : 0;
        return count;
    };
}
console.log(codes("abab")(), innerOnly("xxa")());`;
    const { cpp } = compileIrSource(source, {
        fileName: "string-index-closure.ts",
    });
    // Both the enclosing function and the capturing closures declare their own
    // StringIndex over the captured string local.
    const indexDecls = cpp.match(
        /bbl::js::StringIndex l\d+_s_units\(l\d+_s\);/g,
    );
    assert.equal(indexDecls?.length, 3);
    return expectNodeOutput(t, "string-index-closure", cpp, source);
});

test("counts a string a loop reads the length and the character codes of once, as Node does", (t) => {
    const source = `function bytes(text: string): Uint8Array {
    const bin = text + "é";
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}
function points(text: string): string {
    let out = "";
    let i = 0;
    while (i < text.length) {
        const point = text.codePointAt(i)!;
        out += text.charAt(i).length + text.charAt(i).charCodeAt(0) + point.toString(16) + text.charCodeAt(i++) + " ";
        if (point > 0xffff) i++;
    }
    return out + String(text.charCodeAt(i)) + text.charAt(-1) + text.charAt(-0.5) + String(text.codePointAt(i));
}
function captured(text: string): () => number {
    const s = text + "é";
    return () => {
        let sum = 0;
        for (let i = 0; i < s.length; i++) sum += s.charCodeAt(i);
        return sum;
    };
}
function words(list: readonly string[]): number {
    let sum = 0;
    for (const word of list) sum += word.length;
    return sum;
}
let binary = "";
for (let i = 0; i < 200000; i++) binary += String.fromCharCode((i * 7) % 256);
const data = bytes(binary);
let total = 0;
for (const byte of data) total += byte;
console.log(data.length, total, data[129], points("aé😀z\\ud83d"), captured("ab")(), words(["é", "ab"]));`;
    const { cpp } = compileIrSource(source, {
        fileName: "string-index-length.ts",
    });
    assert.match(
        cpp,
        /for \(; l\d+_i < bbl::js::string_length\((l\d+_bin_units)\);[\s\S]*?string_char_code_at\(\1, l\d+_i\)/,
    );
    assert.match(cpp, /string_char_at\(l\d+_text_units, /);
    assert.match(cpp, /string_code_point_at\(l\d+_text_units, /);
    assert.match(cpp, /bbl::js::StringIndex l\d+_s_units\(l\d+_s\);/);
    // One read a turn of a string the turn itself declares counts it once already.
    assert.doesNotMatch(cpp, /l\d+_word_units/);
    return expectNodeOutput(t, "string-index-length", cpp, source);
});

test("reads a string that changes while a loop reads it as it is at each turn, as Node does", (t) => {
    const source = `const codes: number[] = [];
function reassigned(text: string): string {
    let s = text;
    let out = "";
    for (let i = 0; i < s.length; i++) {
        out += s.charCodeAt(i) + s.charAt(i) + s[i] + ",";
        if (i === 1) s = "xyé";
    }
    return out;
}
function grown(): string {
    let s = "é";
    for (let i = 0; i < s.length && s.length < 6; i++) s += s.charAt(i) + s.codePointAt(i);
    return s;
}
function parameter(text: string): number {
    let turns = 0;
    while (turns < text.length) {
        turns++;
        if (text.charCodeAt(0) === 97) text = text.slice(1);
    }
    return turns * 10 + text.length;
}
function closed(): string {
    let s = "abc";
    const cut = () => {
        s = s.slice(1) + "éé";
    };
    for (let i = 0; i < s.length && i < 6; i++) {
        codes.push(s.charCodeAt(i), s.length);
        if (i % 2 === 0) cut();
    }
    return s;
}
let shared = "one";
function lengthen(): void {
    shared += "é";
}
function global(): string {
    let out = "";
    for (let i = 0; i < shared.length && i < 5; i++) {
        out += shared.length + shared.charAt(i);
        lengthen();
    }
    return out;
}
function turns(list: readonly string[]): string {
    let out = "";
    for (const word of list) {
        const upper = word + "é";
        for (let i = 0; i < upper.length; i++) out += upper.charCodeAt(i) + upper.charAt(i);
        out += word.length;
    }
    return out;
}
console.log(reassigned("abcdef"), grown(), parameter("aabé"), closed(), codes.join(), global(), shared, turns(["a", "bc", ""]));`;
    const { cpp } = compileIrSource(source, {
        fileName: "string-index-changes.ts",
    });
    // Only a string nothing writes has a view: `upper`, a new one at each turn.
    assert.deepEqual(
        [...new Set(cpp.match(/bbl::js::StringIndex l\d+_(\w+)_units/g))]
            .length,
        1,
    );
    assert.match(cpp, /bbl::js::StringIndex l\d+_upper_units/);
    return expectNodeOutput(t, "string-index-changes", cpp, source);
});

test("answers every position of a string a loop reads, as Node does", (t) => {
    const source = `const at = [0, 1, 2, 3, 4, 5, 6, 7, 8, 99, -1, -0.5, 0.9, 1.5, 2.999, -0, NaN, Infinity, -Infinity, 4294967296];
const code = (text: string | undefined) =>
    text === undefined ? "none" : text.length === 0 ? "empty" : text.split("").map((each) => each.charCodeAt(0).toString(16)).join("+");
function all(text: string): string {
    const out: string[] = [String(text.length)];
    for (const i of at)
        out.push([text.length, text.charCodeAt(i), code(text.charAt(i)), String(text.codePointAt(i)), code(text[i])].join(":"));
    return out.join(" ");
}
function direct(text: string): string {
    return [text.length, text.charCodeAt(1), code(text.charAt(-0.5)), String(text.codePointAt(1)), code(text[1])].join(":");
}
const texts = ["", "abc", "éàü", "a😀b", "\\ud83d", "a\\ude00\\ud83d", "\\ud83d\\ude00\\ud83d", "漢字€", "x".repeat(70) + "é😀"];
for (const text of texts) console.log(all(text), direct(text));`;
    const { cpp } = compileIrSource(source, {
        fileName: "string-index-positions.ts",
    });
    assert.match(cpp, /bbl::js::StringIndex l\d+_text_units/);
    return expectNodeOutput(t, "string-index-positions", cpp, source);
});

test("reads a captured string outside a loop without a code-unit index per call, as Node does", (t) => {
    const source = `function words(text: string): number {
    const s = text + " ";
    let pos = 0;
    const peek = () => s[pos];
    const skipSpaces = () => {
        while (s[pos] === " ") pos++;
    };
    let found = 0;
    while (pos < s.length) {
        skipSpaces();
        if (peek() === undefined) break;
        found++;
        while (peek() !== undefined && peek() !== " ") pos++;
    }
    return found;
}
console.log(words("  one two  é three"));`;
    const { cpp } = compileIrSource(source, {
        fileName: "string-index-peek.ts",
    });
    // `words` and `skipSpaces` loop over the string; `peek` reads one unit a call.
    const indexDecls = cpp.match(
        /bbl::js::StringIndex l\d+_s_units\(l\d+_s\);/g,
    );
    assert.equal(indexDecls?.length, 2);
    return expectNodeOutput(t, "string-index-peek", cpp, source);
});

test("evaluates a native closure's callee once when its body takes several captures, as Node does", (t) => {
    const source = `let made = 0;
function make(a: number[], s: string): () => number {
    made++;
    return () => a.length + s.length;
}
function run(): number {
    return make([1], "xy")();
}
function makeSwapper(a: number[], s: string): () => number {
    return () => {
        swapped = makeSwapper([], "");
        return a.length + s.length;
    };
}
let swapped = makeSwapper([1, 2, 3], "abcd");
const fromGlobal = swapped();

let steps = 0;
async function next(): Promise<() => boolean> {
    steps++;
    const tag = "s" + steps;
    const items = [steps];
    return () => items[0]! < 3 && tag.length > 0;
}
async function loopAwaited(): Promise<number> {
    let count = 0;
    while ((await next())()) {
        count++;
    }
    return count;
}
async function main(): Promise<void> {
    console.log(run(), made, fromGlobal, await loopAwaited(), steps);
}
void main();`;
    const { cpp } = compileIrSource(source, {
        fileName: "closure-callee-once.ts",
    });
    // `run` binds `make([1], "xy")` once into a temporary and passes its
    // captures without redundant referenceArgument copies.
    assert.match(
        cpp,
        /double f\d+_run\(\) \{[\s\S]*?auto (t\d+) = f\d+_make\([\s\S]*?return f\d+_anonymous\(\1\.c0, \1\.c1\);/,
    );
    // The global closure stays inline with referenceArgument copies.
    assert.match(
        cpp,
        /f\d+_anonymous\(bbl::js::Array<double>\(g\d+_swapped\.ref\("swapped"\)\.c0\), std::string\(g\d+_swapped\.ref\("swapped"\)\.c1\)\)/,
    );
    // An awaited callee in a loop test runs at the start of the loop's
    // body, once per iteration.
    assert.match(
        cpp,
        /for \(; true; \) \{\s*\[\[maybe_unused\]\] env_\d+ (l\d+___await_\d+) = \(co_await f\d+_next_async\(\)\);\s*if \(f\d+_anonymous\(\1\.c0, \1\.c1\)\)/,
    );
    return expectNodeOutput(t, "closure-callee-once", cpp, source, {
        settled: true,
    });
});

test("returns the absent reference when a function whose result is a struct or undefined runs off its body, as Node does", (t) => {
    const source = `interface Hit { x: number; y: number }
function maybeHit(ok: boolean): Hit | undefined {
    if (ok) return { x: 1, y: 2 };
}
function use(ok: boolean): number {
    const h = maybeHit(ok);
    return h ? h.x : -1;
}
console.log(use(true), use(false));`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-fall-through-undefined.ts",
    });
    assert.match(
        cpp,
        /bbl::js::Ref<native_(\d+)> f\d+_maybeHit\([\s\S]*?return bbl::js::Ref<native_\1>\{\};\s*\}/,
    );
    assert.doesNotMatch(
        cpp,
        /A function whose result is unboxed returned undefined/,
    );
    return expectNodeOutput(t, "struct-fall-through-undefined", cpp, source);
});

test("emits tagged closure identity tags as non-const inline storage so /OPT:ICF cannot fold them", (t) => {
    const source = `function apply(fn: unknown, n: number): number {
    return (fn as (n: number) => number)(n);
}
function makeAdd(base: number): (n: number) => number {
    return (n: number) => n + base;
}
function makeMul(factor: number): (n: number) => number {
    return (n: number) => n * factor;
}
const fns: unknown[] = [makeAdd(10), makeMul(20), Math.abs];
for (const fn of fns) console.log(apply(fn, 3));`;
    const { cpp } = compileIrSource(source, {
        fileName: "tagged-closure-non-const-tag.ts",
    });
    const tags = cpp.match(/inline char f\d+_\w+_tag = 0;/g);
    assert.ok(
        (tags?.length ?? 0) >= 2,
        "expected non-const inline closure tags",
    );
    assert.doesNotMatch(cpp, /constexpr char f\d+_\w+_tag/);
    assert.doesNotMatch(cpp, /\bconst char f\d+_\w+_tag/);
    return expectNodeOutput(t, "tagged-closure-non-const-tag", cpp, source);
});

test("a defaulted parameter takes its default for a property a parsed document lacks, as Node does", (t) => {
    const source = `interface S { v?: boolean; n?: number; s?: string; list?: number[] }
function flag(on = true): boolean { return on; }
function maybe(on: boolean | undefined = true): string { return String(on); }
function num(a = 4): number { return a; }
function str(a = "d"): string { return a; }
function count(list: number[] = [1, 2]): number { return list.length; }
function wide(a: string | number = "w"): string { return typeof a + a; }
class K { constructor(public t = "dflt", public z = 3) {} show(n = 5): string { return this.t + this.z + n; } }
const arrow = (a = "arrow"): string => a;
const pick: ((a?: string) => string)[] = [str, arrow];
function read(text: string): void {
    const o: S = JSON.parse(text);
    const k = new K(o.s, o.n);
    console.log(flag(o.v), maybe(o.v), num(o.n), str(o.s), count(o.list), wide(o.s), k.show(o.n), arrow(o.s), pick.map((f) => f(o.s)).join());
}
read(String("{}"));
read(String('{"v":false,"n":0,"s":"","list":[]}'));
const rows: S[] = JSON.parse(String('[{},{"n":7}]'));
console.log(rows.map((row) => num(row.n)).join());`;
    const { cpp } = compileIrSource(source, {
        fileName: "defaults-document.ts",
    });
    return expectNodeOutput(t, "defaults-document", cpp, source);
});

test("a defaulted parameter takes its default for a value of several kinds that is undefined, as Node does", (t) => {
    const source = `function str(a: string | null | undefined = "d"): string { return String(a); }
function mix(a: string | number | undefined = "m"): string { return String(a); }
function narrow(a: string | number = "n"): string { return String(a); }
function run(pick: number): void {
    let u: string | null | undefined;
    if (pick > 0) u = pick > 1 ? null : "x";
    let v: string | number | undefined;
    if (pick > 0) v = pick > 1 ? 1 : "y";
    console.log(str(u), mix(v), narrow(v));
}
for (let i = 0; i < 3; i++) run(i);`;
    const { cpp } = compileIrSource(source, {
        fileName: "defaults-variant.ts",
    });
    return expectNodeOutput(t, "defaults-variant", cpp, source);
});

test("an async function or a generator that only throws throws from its coroutine, whatever its message says, as Node does", async (t) => {
    const source = `const caught: string[] = [];
async function f(): Promise<number> { throw new Error("say co_await now"); }
async function g(): Promise<number> { throw new Error("plain"); }
async function pick(n: number): Promise<number> { if (n > 1) { throw new Error("co_return " + n); } else { throw new Error("co_yield"); } }
f().catch((e: Error) => caught.push(e.message));
g().catch((e: Error) => caught.push(e.message));
pick(1).catch((e: Error) => caught.push(e.message));
pick(2).catch((e: Error) => caught.push(e.message));
function* gen(): Generator<number> { throw new Error("co_yield in a text"); }
const it = gen();
console.log("made");
try { it.next(); } catch (e) { console.log((e as Error).message); }
Promise.resolve().then(() => 0).then(() => 0).then(() => console.log(caught.join()));`;
    const { cpp } = compileIrSource(source, {
        fileName: "throwing-coroutine.ts",
    });
    return expectNodeOutput(t, "throwing-coroutine", cpp, source, {
        settled: true,
    });
});

test(
    "an asserted read of a hole a store left refuses, and the store does not",
    { skip: !native },
    () => {
        const { cpp } = compileIrSource(
            `let kept = ""; const texts = ["x"]; texts[2] = "z"; console.log(texts.length); kept = texts[1]!; console.log(kept);`,
            { fileName: "hole-element.ts" },
        );
        assert.throws(
            () =>
                runGeneratedProgram(native!, "ir-emit/hole-element", cpp, {
                    flags: OBSERVE_CONSOLE_FLAGS,
                }),
            /Uncaught application error: .*an absent value is used as present[^]*stdout:\n3\n$/,
        );
    },
);

for (const [kind, more] of [
    ["held by no place as absent", ""],
    [
        "held by another place as null",
        `
let chosen: E | null = null;
const choose = (i: number): void => { chosen = i < 0 ? null : list[0]!; };
choose(0); choose(-1); console.log(chosen === null);`,
    ],
] as const)
    test(`a hole of an array of objects ${kind} is handed on as Node hands it`, async (t) => {
        const source = `
interface E { id: number; x: number }
const list: E[] = [];
const set = (index: number): void => { list[index] = { id: index, x: 1 }; };
for (let i = 0; i < 3; i++) set(i * 2);
const out: E[] = []; let c = 0;
const take = (e: E): void => { c++; out.push(e); };
const run = (name: string, f: () => void): void => { c = 0; out.length = 0; let s = "ok"; try { f(); } catch (error) { s = "threw " + (error as Error).name; } console.log(name, c, out.length, s); };
run("for of param", () => { for (const e of list) take(e); });
run("for of push", () => { for (const e of list) out.push(e); });
run("for of let", () => { let last = list[0]!; for (const e of list) { last = e; c++; } out.push(last); });
run("for of record", () => { const rows: { e: E }[] = []; for (const e of list) rows.push({ e }); c = rows.length; });
run("for of set", () => { const rows = new Set<E>(); for (const e of list) rows.add(e); c = rows.size; });
run("for of closure", () => { const fs: (() => E)[] = []; for (const e of list) fs.push(() => e); for (const f of fs) { f(); c++; } });
run("for of return", () => { const last = (): E => { for (const e of list) if (c++ === 1) return e; return list[0]!; }; out.push(last()); });
run("index param", () => { take(list[1]!); });
run("index const", () => { const e = list[1]!; take(e); });
run("index push", () => { out.push(list[1]!); });
run("index return", () => { const at = (i: number): E => list[i]!; out.push(at(1)); });
run("spread", () => { out.push(...list); });
run("copy", () => { for (const e of [...list]) take(e); });
run("entries", () => { for (const [i, e] of list.entries()) { c += i; out.push(e); } });
run("from", () => { Array.from(list).forEach((e) => take(e)); });
run("destructure", () => { const [, b] = list as [E, E]; take(b); });
run("at", () => { take(list.at(1)!); });
run("deref", () => { for (const e of list) c += e.x; });
run("asked", () => { let last = list[0]!; for (const e of list) { last = e; if (e === undefined) c++; out.push(e); } });${more}`;
        const { cpp } = compileIrSource(source, {
            fileName: "handed-holes.ts",
        });
        return expectNodeOutput(
            t,
            more ? "handed-holes-null" : "handed-holes",
            cpp,
            source,
        );
    });

test("an array proved to have no hole is read, looped over and given to callbacks with no test of one", () => {
    const uses = `let sum = 0; let text = "";
for (const x of xs) sum = Math.max(sum, x);
for (const name of names) text += name;
xs.forEach((x, i) => { sum += x * i; });
console.log(sum, text, xs.map((x) => x + 1), names.filter((name) => name > "a"), xs.reduce((a, b) => a + b, 0), names.find((name) => name === "b"), names.some((name) => name === "c"));`;
    const emitted = (made: string): string =>
        compileIrSource(`${made}\n${uses}`, { fileName: "proved.ts" }).cpp;
    const tests = /ElementSlot|array_item|array_write_index/;
    const proved = emitted(`const xs = [1, 2]; const names: string[] = [];
xs.push(3); names.push("a", "b"); names[0] = "z"; names[names.length] = "c";
xs.copyWithin(0, 1); names.copyWithin(1, 0, 1);
for (let i = 0; i < xs.length; i++) xs[i] = xs[i]! + 1;
const n = 3; const more = new Array<number>(n).fill(0); for (let i = 0; i < n; i++) more[i] = i; xs.push(...more);`);
    assert.doesNotMatch(proved, tests);
    assert.match(proved, /const double& element/);
    assert.match(proved, /const std::string& element/);
    assert.match(proved, /bbl::ir::read_now\(t\d+\[t\d+\]\)/);
    // One store past the end, and the same uses ask whether a slot is empty.
    assert.match(
        emitted(
            `const xs = [1, 2]; xs[5] = 3; const names = ["a"]; names[4] = "b";`,
        ),
        tests,
    );
});

/** Whether the array whose `map` the program ends with is proved to have no empty slot. */
function provedFull(source: string): boolean {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        resolve("hole-trap.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    let mapped: IrExpression | undefined;
    walkFunction(ir.entry, (value) => {
        if (
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.name === "Array.prototype.map"
        )
            mapped = value.callee.receiver;
    });
    assert.ok(mapped);
    return analyzeStorage(ir, checker).dense(mapped);
}

/** The traps the compiler refuses, by what it says. */
const REFUSED_HOLE_TRAPS: ReadonlyMap<string, RegExp> = new Map([
    ["static getter", /static class accessor/],
    ["getter run by Object.values", /Object\.values of a value/],
    ["const, popped through call", /Array\.prototype read as a value/],
    ["const, popped through Reflect.apply", /Reflect\.apply/],
    ["const, spliced through apply", /Array\.prototype read as a value/],
    ["const, length by Reflect.set", /Reflect\.set/],
    ["deleted by Reflect", /Reflect\.deleteProperty/],
    ["holes of a split's kind", /Array\.of/],
    ["const, popped by an unknown found a function", /'pop' is not spelled/],
    ["const, popped by a callback given its this", /forEach takes 1 argument/],
    ["this: splice.apply through a table", /Array\.prototype read as a value/],
    ["this: Reflect.apply", /Reflect\.apply/],
    ["this: forEach's thisArg", /Array\.prototype read as a value/],
    ["this: call.call", /Function\.prototype read as a value/],
    ["this: subclass", /super\(\) of the library's Array/],
    ["this: spread to call", /a spread receiver/],
    ["a hole in a literal", /an array hole/],
]);
/** The traps the native program stops in, by what it says: a property its object's type has not, a row that is a list, a method of a method. */
const STOPPED_HOLE_TRAPS: ReadonlyMap<string, RegExp> = new Map([
    ["getter run by Object.assign", /property write of 'n' is not represented/],
    ["element destructured into, rest", /Unexpected variant member/],
    ["const, popped by a call called", /read of 'call' on a function/],
    [
        "this: own method on the array",
        /property write of 'cut' is not represented/,
    ],
]);
const ROW = "interface Row { id: number }";

/** A program with each name it declares at its top followed by `suffix`: several make one program. */
function withOwnNames(source: string, suffix: string): string {
    const file = ts.createSourceFile(
        "trap.ts",
        source,
        ts.ScriptTarget.ESNext,
        true,
    );
    const own = new Set<string>();
    const declare = (name: ts.BindingName): void => {
        if (ts.isIdentifier(name)) own.add(name.text);
        else
            for (const element of name.elements)
                if (ts.isBindingElement(element)) declare(element.name);
    };
    for (const statement of file.statements)
        if (ts.isVariableStatement(statement))
            for (const each of statement.declarationList.declarations)
                declare(each.name);
        else if (
            (ts.isFunctionDeclaration(statement) ||
                ts.isClassDeclaration(statement) ||
                ts.isInterfaceDeclaration(statement) ||
                ts.isTypeAliasDeclaration(statement)) &&
            statement.name
        )
            own.add(statement.name.text);
    let text = "";
    let copied = 0;
    const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node) && own.has(node.text)) {
            const { parent } = node;
            const shorthand =
                ts.isShorthandPropertyAssignment(parent) ||
                (ts.isBindingElement(parent) &&
                    ts.isObjectBindingPattern(parent.parent) &&
                    !parent.propertyName);
            const member =
                (ts.isPropertyAccessExpression(parent) ||
                    ts.isPropertyAssignment(parent) ||
                    ts.isClassElement(parent) ||
                    ts.isTypeElement(parent)) &&
                parent.name === node;
            const field =
                ts.isBindingElement(parent) && parent.propertyName === node;
            if (!member && !field) {
                text += `${source.slice(copied, node.getStart(file))}${shorthand ? `${node.text}: ` : ""}${node.text}${suffix}`;
                copied = node.end;
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return text + source.slice(copied);
}

test("no array Node leaves a hole in is proved to have none", async () => {
    const wrong: string[] = [];
    for (const [name, trap] of holeTraps) {
        const { stdout, uncaught } = await nodeSettled(
            `(async () => {\n${trap}\nlet holes = 0;\nfor (let at = 0; at < rows.length; at++) if (!(at in rows)) holes++;\nconsole.log(holes);\n})();`,
        );
        assert.equal(uncaught, undefined, name);
        assert.match(stdout, /^\d+\n$/, name);
        let full = false;
        try {
            full = provedFull(
                `${ROW}\n${trap}\nrows.map((row) => row.id);\nexport {};`,
            );
        } catch (error) {
            // Refused before its storage is analysed.
            assert.ok(error instanceof CompileError);
            assert.ok(REFUSED_HOLE_TRAPS.has(name), name);
        }
        if (full && stdout !== "0\n") wrong.push(name);
    }
    assert.deepEqual(wrong, []);
});

test("an array has the holes Node leaves in it, however its stores are ordered", async (t) => {
    const shown =
        "console.log(rows.length, rows.map((row) => row === undefined ? -1 : row.id), rows.findIndex((row) => row === undefined));";
    for (const [name, message] of REFUSED_HOLE_TRAPS)
        assert.throws(
            () =>
                compileIrSource(
                    `${ROW}\n${holeTraps.get(name)!}\n${shown}\nexport {};`,
                    { fileName: "refused-trap.ts" },
                ),
            message,
            name,
        );
    // A removal taken as a value says every array of its program may be
    // shortened: those traps are a program of their own, to hide no other.
    const taking = /\b(?:pop|splice)\b(?!\()|\[name\]/;
    const accepted = [...holeTraps].filter(
        ([name]) =>
            !REFUSED_HOLE_TRAPS.has(name) && !STOPPED_HOLE_TRAPS.has(name),
    );
    await t.test(
        "a trap stops where it is not represented",
        { skip: !native },
        () => {
            for (const [name, message] of STOPPED_HOLE_TRAPS) {
                const { cpp } = compileIrSource(
                    `${ROW}\n${holeTraps.get(name)!}\n${shown}\nexport {};`,
                    { fileName: "stopped-trap.ts" },
                );
                assert.throws(
                    () => {
                        runGeneratedProgram(
                            native!,
                            "ir-emit/stopped-trap",
                            cpp,
                        );
                    },
                    message,
                    name,
                );
            }
        },
    );
    for (const [program, traps] of [
        ["hole-traps", accepted.filter(([, trap]) => !taking.test(trap))],
        ["taken-hole-traps", accepted.filter(([, trap]) => taking.test(trap))],
    ] as const) {
        assert.ok(traps.length > 0);
        const run = traps
            .map(([name, trap], at) =>
                withOwnNames(
                    `${trap}\nconsole.log(${JSON.stringify(name)});\n${shown}`,
                    `_${at}`,
                ),
            )
            .join("\n");
        const { cpp, manifest } = compileIrSource(
            `${ROW}\n${run}\nexport {};`,
            {
                fileName: `${program}.ts`,
            },
        );
        await expectNodeOutput(
            t,
            program,
            cpp,
            `${ROW}\n(async () => {\n${run}\n})();`,
            {
                settled: true,
                flags: irRuntimeMacroFlags(manifest.features),
            },
        );
    }
});

test("a search gives its callback undefined for the slots it removes, whatever removes them, as Node does", (t) => {
    const searches = [
        "names.length--;",
        "names.splice(1);",
        "[1].forEach(() => { names.splice(1); });",
        "new Cut();",
        "cuts(1);",
        "less(1);",
        "seen += cutter.size;",
        "seen += `${text}`.length;",
        "for (const each of cutting()) seen += each;",
        "taken();",
    ];
    const source = `let names: string[] = [];
let seen = 0;
class Cut { constructor() { names.splice(1); } }
class Text { toString(): string { names.splice(1); return "cut"; } }
const text = new Text();
const cutter = { get size(): number { names.splice(1); return 1; } };
function* cutting(): Generator<number> { names.splice(1); yield 1; }
const cuts = (deep: number): void => { if (deep > 0) less(deep - 1); names.splice(1); };
const less = (deep: number): void => { if (deep > 0) cuts(deep - 1); };
${searches
    .map(
        (cut, at) => `names = ["a", "b", "c"];
${cut === "taken();" ? "const taken = names.pop.bind(names);" : ""}
names.find((name) => { console.log(${at}, name); ${cut} return false; });
names = ["a", "b", "c"];
${cut === "taken();" ? "" : `console.log(names.findIndex((name) => { ${cut} return name === undefined; }));`}`,
    )
    .join("\n")}
const counts = [1, 2, 3];
console.log(counts.findIndex((count) => { counts.pop(); counts.pop(); return !(count > 0); }), seen);`;
    const { cpp } = compileIrSource(source, { fileName: "cut-searches.ts" });
    return expectNodeOutput(t, "cut-searches", cpp, source);
});

test("a deleted element, a copy and a definition leave a native array the slots Node leaves", (t) => {
    const source = `const counts: number[] = [1, 2, 3];
console.log(delete counts[1], delete counts[7], counts, counts.length, 1 in counts, counts[1]);
const names: string[] = ["a", "b", "c"];
delete names[2];
console.log(names, names.findIndex((name) => name === undefined), names.map((name) => name.length));
const made = new Array<string>(3);
made[2] = "z";
let copied: string[] = ["y"];
copied = structuredClone(made);
console.log(copied.findIndex((name) => name === undefined), copied.find((name) => name === undefined), copied);
for (const name of copied) console.log(name === undefined);
const read = (text: string): number[] => JSON.parse(text);
const xs = read("[1,2,3]");
xs[5] = 4;
console.log(xs.findIndex((x) => x === undefined), xs);
const lengths = Array.from({ length: 2 }) as string[];
console.log(lengths.findIndex((text) => text === undefined), lengths.length);
const fixed: number[] = [1, 2, 3];
Object.defineProperty(fixed, "length", { value: 1 });
Object.defineProperty(fixed, 0, { value: 5 });
Object.defineProperty(fixed, 3, { value: 9, writable: true, enumerable: true, configurable: true });
console.log(fixed, fixed.length);
const given: number[] = [1];
Object.assign(given, { 3: 4 });
console.log(given.findIndex((x) => x === undefined), given);`;
    const { cpp } = compileIrSource(source, { fileName: "deleted-slots.ts" });
    return expectNodeOutput(t, "deleted-slots", cpp, source);
});

test("a loop over an array gives the holes a store left as undefined, as Node does", (t) => {
    const source = `interface Point { x: number }
const flags = [true]; flags[2] = true;
for (const flag of flags) if (!flag) console.log("read", flag);
const points: (Point | null)[] = [null]; points[2] = { x: 1 };
for (const point of points) if (point === undefined) console.log("read"); else console.log(point === null);`;
    const { cpp } = compileIrSource(source, { fileName: "looped-hole.ts" });
    return expectNodeOutput(t, "looped-hole", cpp, source);
});

test("defines no function no call reaches but a dynamic class's, as Node does", (t) => {
    const source = `class Counter {
    count = 0;
    add(by: number): number { this.count += by; return this.count; }
    reset(): void { this.count = this.start(); }
    private start(): number { return 0; }
}
function makeTimer(ticks: number): { tick(): number; dispose(): void } {
    return { tick: () => ++ticks, dispose: () => { ticks = unused(ticks); } };
}
function unused(value: number): number { return -value; }
class Shape { area(): number { return 0; } named(): string { return "shape"; } }
class Square extends Shape { area(): number { return 4; } }
const counter = new Counter();
const timer = makeTimer(2);
const shapes: any[] = [new Square(), new Shape()];
console.log(counter.add(3), timer.tick());
for (const shape of shapes) console.log(shape.area(), typeof shape["na" + "med"]);`;
    const { cpp } = compileIrSource(source, { fileName: "unreached.ts" });
    assert.doesNotMatch(cpp, /Counter_reset|Counter_start|_unused\(/);
    return expectNodeOutput(t, "unreached", cpp, source);
});

test("converts a string to a number, and passes a literal, without a copy of it", (t) => {
    const source = `let made = "";
function add(text: string, times: number): number {
    for (let i = 0; i < times; i++) made += text;
    return text.length;
}
const texts = [" 12 ", "0x1f", "", "1e3", "x", "-Infinity"];
for (const text of texts) console.log(Number(text), +text, -text.trim());
console.log(add("ab", 2) + add("c", 1), made);`;
    const { cpp } = compileIrSource(source, {
        fileName: "string-operands.ts",
    });
    assert.match(cpp, /bbl::js::number_from_string\(/);
    assert.doesNotMatch(cpp, /to_number\(bbl::ir::box\(/);
    assert.doesNotMatch(cpp, /std::string\(std::string\(/);
    return expectNodeOutput(t, "string-operands", cpp, source);
});

test("spells no lambda for an expression whose operands need no order, and keeps the order of the others, as Node does", (t) => {
    const inOrder = `interface Entity { kind: string; step: number; label?: string; next?: Entity; tags?: string[] }
const kinds = new Set(["door", "lift"]);
const byKind = new Map<string, Entity>();
function known(kind: string): string {
    if (byKind.get(kind)) return "known";
    return "unknown";
}
function walk(values: readonly number[]): number {
    let at = 0;
    let sum = 0;
    while (at < values.length) sum += values[at++]!;
    let left = values.length;
    while (left-- > 0) sum -= left;
    const last = --at;
    const scaled = (sum *= 2);
    return last + scaled + at;
}
function later(entity: Entity): () => boolean {
    const read = (): boolean => kinds.has(entity.kind) && count > 0;
    let count = entity.step;
    count += 1;
    return read;
}
interface Options { depth?: number; name?: string; on?: boolean; near?: { at: number } }
class Lift { at: Entity | undefined; steps = 0; }
const lift = new Lift();
function chained(entity: Entity | undefined): string {
    const label = entity?.label ?? "none";
    const step = entity?.next?.step ?? 0;
    const tags = lift.at?.tags?.length ?? 0;
    return label + step + tags;
}
function options(from: Options): number {
    const depth = from.depth ?? 1;
    const near = from.near?.at ?? depth;
    return near + (from.on ? 1 : 0) + (lift.steps || 4);
}
function copies(entity: Entity, more: readonly number[]): number {
    const all = [0, ...more, entity.step, ...more];
    const counts: Record<string, number> = { one: entity.step, two: all.length };
    return all.length + counts["one"]!;
}
function pairs(values: Float32Array | undefined): number {
    let total = 0;
    for (let i = 0; i + 1 < values!.length; i += 2) total += values![i + 1]! * 2;
    return total;
}
function moved(entity: Entity): void {
    lift.at = entity;
    lift.steps += entity.step;
    lift.at.next ??= { kind: "end", step: 0 };
}
interface Mark { at?: number; label?: string }
interface Panel { size?: number[] | null }
interface Cell { value: number; unset?: number }
interface Tool { mark: Mark; close: (n: number) => string }
function makeTool(name: string, marks: string[]): Tool {
    let closed = 0;
    return { mark: name === "a" ? { at: 1 } : {}, close: (n) => name + (closed += n) + marks.length };
}
const tools: { now: Tool } = { now: makeTool("a", ["m"]) };
function stored(panel: Panel, size: number[] | undefined): boolean {
    panel.size = size;
    return "at" in tools.now.mark;
}
function closing(): string {
    return tools.now.close(2);
}
function unset(cell: Cell | undefined): number | undefined {
    return cell!.unset;
}
const entities: Entity[] = [{ kind: "door", step: 1 }, { kind: "lamp", step: 2 }];
console.log(walk([4, 5, 6]), later(entities[0]!)(), later(entities[1]!)());
byKind.set("door", entities[0]!);
console.log(known("door"), known("none"));
moved({ kind: "a", step: 2, label: "l", tags: ["t"] });
console.log(chained(lift.at), chained(undefined), options({}), options({ depth: 3, near: { at: 4 }, on: true }), pairs(new Float32Array([1, 2, 3])), copies({ kind: "c", step: 1 }, [1, 2]));
const panel: Panel = { size: null };
console.log(stored(panel, [1]), panel.size?.length, closing(), closing(), unset({ value: 1 }));
tools.now = makeTool("b", []);
console.log(stored(panel, undefined), panel.size === undefined, closing());`;
    const ordered = `
const slots = [0, 0, 0, 0, 0, 0];
const three = (a: number, b: number, c: number): string => a + "," + b + "," + c;
function mixed(from: number): void {
    let i = from;
    slots[i++] = i + i++;
    console.log(i, slots.join());
    console.log(i++ + i++, i-- - --i, i + (i += 2), (i *= 2) - i);
    console.log(three(i, i++, i), three(i--, i, --i));
    i = i++ + 1;
    i += i++ + ++i;
    console.log(i, i * 2 + i++, (i -= 3) * i);
}
mixed(1);`;
    const compiled = (source: string): string =>
        compileIrSource(source, { fileName: "unordered-operands.ts" }).cpp;
    const [functions] = compiled(inOrder).split("void entry() {");
    assert.doesNotMatch(functions!, /\[&\]/);
    const source = inOrder + ordered;
    return expectNodeOutput(t, "unordered-operands", compiled(source), source);
});

test("evaluates operands that write, throw, await or give a temporary as Node does", async (t) => {
    for (const [name, source] of operandOrderTraps) {
        const { cpp } = compileIrSource(source, {
            fileName: `operand-order-${name}.ts`,
        });
        await expectNodeOutput(t, `operand-order-${name}`, cpp, source, {
            settled: true,
        });
    }
});

test("defines a literal's shape only where an object literal is made of it", (t) => {
    const source = `interface Point { x: number; y: number }
const points: Point[] = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
let sum = 0;
for (const point of points) sum += point.x * point.y;
const frozen: any = Object.freeze({ label: "sum", sum });
console.log(JSON.stringify(frozen), Object.isFrozen(frozen));`;
    const { cpp } = compileIrSource(source, { fileName: "literal-shapes.ts" });
    assert.deepEqual(
        [...cpp.matchAll(/Shape& shape_\d+\(\) \{.*literal\((.*?)\)/g)].map(
            (match) => match[1],
        ),
        ['{"label", "sum"}'],
    );
    return expectNodeOutput(t, "literal-shapes", cpp, source);
});

test("reads a field of a class's instance only the top level reads, as Node does", (t) => {
    const source = `class Counter { n = 3; }
class Sub extends Counter { override n = 4; }
const counter = new Counter();
const sub = new Sub();
console.log(counter.n, sub.n);`;
    const { cpp } = compileIrSource(source, { fileName: "entry-shape.ts" });
    return expectNodeOutput(t, "entry-shape", cpp, source);
});

// A number and a method of the names, and a method of the type, of functions
// that read a `this`: only what the tables hold decides how they are called.
test("calls a table's functions as values where no method moved may be one", async (t) => {
    const source = `interface Row { tower: number; name: string }
interface Lamp { tower: number; glow: number[] }
const flags: Row[] = [{ tower: 1, name: "a" }];
const lamps: Lamp[] = [{ tower: 2, glow: [1] }];
const rows = { flag: () => flags, lamp: () => lamps };
const kinds = JSON.parse('["flag","lamp"]') as (keyof typeof rows)[];
class Counter {
    n = 3;
    at(k: number): number { return this.n + k; }
    add(k: number): number { return this.n + k; }
}
const counter = new Counter();
const copy = { n: 100, add: counter.add };
const spot = { at: 4 };
class Timer {
    ticks = 0;
    tick(): void { this.ticks++; }
}
const timer = new Timer();
const shared = { ticks: 5, tick: timer.tick };
shared.tick();
const heard: ((lane: string) => void)[] = [(lane) => console.log(lane)];
const steps: Partial<Record<string, (by: number) => number>> = { one: (by) => by, two: (by) => by * 2 };
let seen = spot.at + counter.at(1) + copy.add(2) + shared.ticks;
for (const name of ["two", "none"]) seen += steps[name]?.(3) ?? 0.5;
for (const kind of kinds) if (rows[kind]()[0]?.tower === 2) seen++;
for (let i = 0; i < heard.length; i++) heard[i]!("lane");
for (const row of flags) seen += row.name.length;
for (const lamp of lamps) seen += lamp.glow.length;
console.log(seen);`;
    const { cpp } = compileIrSource(source, { fileName: "value-table.ts" });
    assert.doesNotMatch(cpp, /keyed_method\(/);
    return expectNodeOutput(t, "value-table", cpp, source);
});

test("runs a class's method on the object it is copied to, as Node does", async (t) => {
    const source = `class Counter {
    n = 3;
    add(k: number): number { return this ? this.n + k : -1; }
    hit(): void { this.n++; }
    arrow(): () => number { return () => this.n; }
    async later(): Promise<number> { await null; return this.n; }
    *each(): Generator<number> { yield this.n; }
}
class Sub extends Counter { override n = 4; }
class Holder { n = 50; add: (k: number) => number = counter.add; }
class Hidden { #x = 1; x(): number { return this.#x; } }
interface Adds { n: number; add(k: number): number }
const run = (adds: Adds): number => adds.add(1);
const make = (add: (k: number) => number): Adds => ({ n: 60, add });
const counter = new Counter();
const copy = { n: 100, add: counter.add, hit: counter.hit, arrow: counter.arrow, later: counter.later, each: counter.each };
copy.hit();
console.log(copy.add(2), copy.arrow()(), [...copy.each()][0], counter.n);
const { add } = counter;
console.log(add(1), { n: 2, add }.add(1), make(add).add(1), new Holder().add(1), run(counter), run(copy));
console.log({ n: 70, add: new Sub().add }.add(1), add.call({ n: 5 } as Counter, 1), add.bind({ n: 6 } as Counter)(1));
const optional: { n: number; add?: (k: number) => number } = { n: 80 };
optional.add = counter.add;
console.log(optional.add?.(1));
const shapes = new Map<string, Adds>([["class", counter], ["copy", { n: 90, add: counter.add }]]);
for (const [name, adds] of shapes) console.log(name, adds.add(1));
const table: { a: (k: number) => number; b: (k: number) => number; n: number } = { a: counter.add, b: (k) => k, n: 7 };
for (const key of ["a", "b"] as const) console.log(table[key](1));
const list = [counter.add];
console.log(list[0]!(1), list.map((each) => each(1)));
const hidden = { x: new Hidden().x };
try { console.log(hidden.x()); } catch (error) { console.log(error instanceof TypeError); }
void copy.later().then((n) => console.log(n));`;
    const { cpp } = compileIrSource(source, { fileName: "copied-method.ts" });
    return expectNodeOutput(t, "copied-method", cpp, source, { settled: true });
});

test("reads and writes a class's statics through the `this` of its static methods, as Node does", (t) => {
    const source = `class Pool {
    static size = 1;
    static names: string[] = ["a"];
    static format = (n: number): string => "#" + n;
    static grow(by = 1): number { this.size += by; this.size++; return this.size; }
    static reader(): () => number { return () => this.size; }
    static label(): string { return this.format(this.size) + this.names.join() + this.doubled(); }
    static doubled(): number { return this.size * 2; }
    static scaled(this: { size: number }, by: number): number { return this.size * by; }
}
class Limits { static max = 4; static half(): number { return this.max / 2; } }
class Tight extends Limits { static own = 7; static sum(): number { return this.own + this.max; } }
console.log(Pool.grow(2), Pool.size, Pool.reader()(), Pool.label());
const other = { size: 10, scaled: Pool.scaled };
console.log(other.scaled(3), Pool.scaled.call({ size: 5 }, 2), Pool.grow.call(Pool, 1));
Limits.max = 8;
console.log(Tight.half(), Tight.sum(), Tight.max, Object.hasOwn(Tight, "max"));`;
    const { cpp } = compileIrSource(source, { fileName: "static-this.ts" });
    return expectNodeOutput(t, "static-this", cpp, source);
});

test("keeps what a function writes to its `arguments`, as Node does", (t) => {
    const source = `function r(...a: number[]): number { arguments[0] = 9; return (arguments[0] as number) + a[0]!; }
console.log(r(1));
function first(x: number, ...rest: number[]): string { x = 5; rest[0] = 6; arguments[1]++; return [x, rest[0], arguments[0], arguments[1], arguments.length].join(); }
console.log(first(1, 2, 3));
function grown(...values: unknown[]): string { arguments[0] = "text"; arguments[1] += 1; return String(arguments[0]) + arguments[1] + values.length; }
console.log(grown(1, 2));
function same(...values: number[]): boolean { const held = arguments; held[0] = 4; return held === arguments && arguments[0] === 4 && values[0] === 1; }
console.log(same(1));
function inner(...values: number[]): number[] { const read = () => { arguments[0] = arguments[0] * 2; return arguments[0] as number; }; return [read(), read(), values[0]!]; }
console.log(inner(3).join());
class K { total: number; constructor(...parts: number[]) { arguments[0] = 10; this.total = arguments[0] + parts.length; } add(...more: number[]): number { return Array.from(arguments as ArrayLike<number>).reduce((a, b) => a + b, this.total) + more.length; } }
console.log(new K(1, 2).total, new K().add(1, 2));
const spread = (...all: number[]): number => all.length;
function pass(...v: number[]): number { return spread(...(arguments as unknown as number[]), v.length); }
console.log(pass(1, 2, 3));`;
    const { cpp } = compileIrSource(source, { fileName: "arguments.ts" });
    return expectNodeOutput(t, "arguments", cpp, source);
});

test("closes the async generator a `for await` leaves, however it leaves it, as Node does", (t) => {
    const source = `const log = (...parts: unknown[]): void => { console.log(parts.map(String).join(" ")); };
async function* ag(name: string, fails = false): AsyncGenerator<number> {
    try { yield 1; await null; yield 2; yield 3; }
    catch { log("never", name); }
    finally { log("closing", name); await Promise.resolve(); log("closed", name); if (fails) throw new Error("close " + name); }
}
async function breaks(): Promise<void> { for await (const v of ag("break")) { log(v); if (v === 2) break; } log("after break"); }
async function returns(): Promise<string> { for await (const v of ag("return")) if (v === 2) return "returned " + v; return "end"; }
async function throws(): Promise<void> { for await (const v of ag("throw")) if (v === 2) throw new Error("body"); }
async function throwsBoth(): Promise<void> { for await (const v of ag("both", true)) if (v === 2) throw new Error("body wins"); }
async function closeFails(): Promise<void> { for await (const v of ag("fails", true)) if (v === 1) break; log("unreached"); }
async function closeFailsReturn(): Promise<number> { for await (const v of ag("failsReturn", true)) return v; return 0; }
async function whole(): Promise<void> { for await (const v of ag("whole")) log(v); }
async function nested(): Promise<void> {
    outer: for (let i = 0; i < 3; i++) {
        for await (const a of ag("a" + i)) {
            for await (const b of ag("b" + i + a)) {
                if (b === 1) continue;
                if (i === 0) continue outer;
                if (a === 2) break outer;
                break;
            }
            log("after inner", i, a);
        }
    }
    log("nested done");
}
async function labelled(): Promise<void> {
    outer: for await (const a of ag("outer")) {
        for await (const b of ag("inner" + a)) { if (a === 1) continue outer; if (b === 2) break outer; }
    }
}
async function inTry(): Promise<string> {
    try { for await (const v of ag("try")) { try { if (v === 2) return "try " + v; } finally { log("inner finally", v); await null; } } }
    finally { log("outer finally"); }
    return "none";
}
async function* relay(): AsyncGenerator<number> { for await (const v of ag("relayed")) { yield v * 10; } }
async function closesRelay(): Promise<void> { for await (const v of relay()) { log(v); break; } }
async function nextFails(): Promise<void> {
    async function* bad(): AsyncGenerator<number> { try { yield 1; throw new Error("next"); } finally { log("bad finally"); } }
    for await (const v of bad()) log(v);
}
async function reported(name: string, run: () => Promise<unknown>): Promise<void> {
    try { log(name, "=>", await run()); } catch (error) { log(name, "threw", (error as Error).message); }
}
async function main(): Promise<void> {
    await reported("breaks", breaks); await reported("returns", returns); await reported("throws", throws);
    await reported("throwsBoth", throwsBoth); await reported("closeFails", closeFails); await reported("closeFailsReturn", closeFailsReturn);
    await reported("whole", whole); await reported("nested", nested); await reported("labelled", labelled);
    await reported("inTry", inTry); await reported("closesRelay", closesRelay); await reported("nextFails", nextFails);
}
void main();`;
    const { cpp } = compileIrSource(source, { fileName: "async-close.ts" });
    return expectNodeOutput(t, "async-close", cpp, source, { settled: true });
});

// Node 22 predates both rules; Chrome 159 follows the specification.
test("an async iteration over a synchronous iterator closes it when its element rejects or it lacks a `throw`, as Chrome does", (t) => {
    const source = `const lines: string[] = [];
const log = (text: string): void => { lines.push(text); };
function ticks(count: number): void { let p = Promise.resolve(); for (let i = 1; i <= count; i++) p = p.then(() => log(String(i))); }
async function flush(): Promise<void> { await new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); }); console.log(lines.join(" ")); lines.length = 0; }
function* rejecting(): Generator<unknown> { try { yield 1; yield Promise.reject(new Error("element")); } finally { log("closed"); } }
async function* overArray(): AsyncGenerator<unknown> { try { yield* [1, 2]; } catch (e) { log((e as Error).name); } }
async function main(): Promise<void> {
    ticks(6);
    try { for await (const v of rejecting()) log("got " + String(v)); } catch (e) { log("threw " + (e as Error).message); }
    await flush();
    const it = overArray(); await it.next(); await it.throw(new Error("passed on")); await flush();
}
void main();`;
    const { cpp } = compileIrSource(source, { fileName: "sync-rejects.ts" });
    if (!native) return t.skip("no native tools");
    runGeneratedProgram(native, "ir-emit/sync-rejects", cpp, {
        expectedOutput: "1 2 got 1 3 closed 4 threw element 5 6\nTypeError\n",
        flags: OBSERVE_CONSOLE_FLAGS,
    });
});

test("closes the generator a loop leaves, also a `for await` over a synchronous one, as Node does", (t) => {
    const source = `const log = (...parts: unknown[]): void => { console.log(parts.map(String).join(" ")); };
function* g(name: string, fails = false): Generator<number> { try { yield 1; yield 2; yield 3; } finally { log("closed", name); if (fails) throw new Error("close " + name); } }
function breaks(): void { for (const v of g("break")) if (v === 2) break; }
function returns(): number { for (const v of g("return")) if (v === 2) return v; return 0; }
function throws(): void { for (const v of g("throw")) if (v === 2) throw new Error("body"); }
function throwsBoth(): void { for (const v of g("both", true)) if (v === 2) throw new Error("body wins"); }
function closeFails(): void { for (const v of g("fails", true)) if (v === 2) break; }
function closeFailsReturn(): number { for (const v of g("failsReturn", true)) return v; return 0; }
function nested(): void { outer: for (let i = 0; i < 3; i++) for (const a of g("a" + i)) for (const b of g("b" + i + a)) { if (b === 1) continue; if (i === 0) continue outer; if (a === 2) break outer; break; } }
function* relay(): Generator<number> { for (const v of g("relayed")) yield v * 10; }
function* delegate(): Generator<number> { yield* g("delegated"); }
function closesRelay(): void { for (const v of relay()) if (v === 20) break; for (const v of delegate()) if (v === 2) break; }
function pattern(): number { const [first] = g("pattern"); return first!; }
function manual(): string { const it = g("manual"); it.next(); const done = it.return(7); return String(done.done); }
async function overSync(): Promise<void> { for await (const v of g("for await")) if (v === 2) break; for (const v of g("in async")) { await null; if (v === 2) return; } }
function reported(name: string, run: () => unknown): void { try { log(name, "=>", run()); } catch (error) { log(name, "threw", (error as Error).message); } }
reported("breaks", breaks); reported("returns", returns); reported("throws", throws); reported("throwsBoth", throwsBoth);
reported("closeFails", closeFails); reported("closeFailsReturn", closeFailsReturn); reported("nested", nested); reported("closesRelay", closesRelay);
reported("pattern", pattern); reported("manual", manual);
void overSync().then(() => log("done"));
function* rejecting(): Generator<Promise<number>> { try { yield Promise.resolve(1); yield Promise.reject(new Error("element")); } finally { console.log("sync finally"); } }
async function elements(): Promise<void> {
    for await (const v of [Promise.resolve(4), 5]) { console.log(v); if (v === 4) continue; break; }
    for await (const v of new Set([1, 2])) { console.log(v); break; }
    for await (const v of rejecting()) { console.log(v); break; }
}
void elements();`;
    const { cpp } = compileIrSource(source, { fileName: "sync-close.ts" });
    return expectNodeOutput(t, "sync-close", cpp, source, { settled: true });
});

test("a variable read before its assignment is undefined, whatever its type says, as Node does", (t) => {
    const source = `function g(p: number): number { var p = p + 1; if (p > 3) { var late = p; } return (late as number | undefined) === undefined ? -1 : late!; }
console.log(g(1), g(5));
function kind(): string { const before = typeof v; var v = 3; return before + v; }
console.log(kind());
function kinds(c: boolean): void { if (c) { var o = { n: 1 }; var list = [1, 2]; var m = new Map([[1, 2]]); var fn = () => 3; var s = "x"; var b = true; }
  console.log(typeof o!, o! === undefined, typeof list!, list! === undefined, typeof m!, !m!, typeof fn!, fn! === undefined, typeof s!, s! === undefined, String(b!)); }
kinds(false); kinds(true);
function sum(): string { const before = v! + 1; var v = 3; return before + "," + v; }
console.log(sum());
function typed(): string { const early = read(); var x = "set"; function read(): string { return typeof x + (x === undefined); } return early + read(); }
console.log(typed());
function assigned(): string { const early = read(); var x: string; x = "set"; function read(): string { return "<" + x + ">"; } return early + read(); }
console.log(assigned());
function loop(): string { const out: string[] = []; for (var i = 0; i < 3; i++) { if (i === 1) { var seen = i; } out.push(String(seen!)); } return out.join() + i; }
console.log(loop());
function either(c: number): string { if (c > 0) { var a = "p"; } else { a = "n"; } switch (c) { case 1: var b = 10; break; case 2: b = 20; break; default: b = 30; } return a + (b + 1); }
console.log(either(1), either(2), either(-1));
function part(c: number): string { switch (c) { case 1: var b = 10; break; case 2: b = 20; } return String(b!) + (b! ?? "none") + (b! ? 1 : 0); }
console.log(part(1), part(2), part(3));
function caught(fail: boolean): string { try { if (fail) throw new Error("x"); var v = 1; } catch { return "caught " + typeof v!; } return "got " + v; }
console.log(caught(true), caught(false));
function counted(): number { var n = 0; const add = () => { n++; }; add(); add(); return n; }
console.log(counted());
function hoisted(): string { const early = read(); var x = "set"; return early + read(); function read(): string { return "<" + x + ">"; } }
console.log(hoisted());
function redeclared(p?: number): number { var q = p ?? 1; var q = q + 1; return q; }
console.log(redeclared(), redeclared(4));
function updates(): string { if (Math.random() > 2) { var n = 1; } n!++; return String(n!); }
console.log(updates());
function compound(): string { if (Math.random() > 2) { var s = "a"; } s! += "b"; return s!; }
console.log(compound());
function destructured(c: boolean): string { if (c) { var { a, b = 2 } = { a: 1 } as { a: number; b?: number }; var [first] = ["f"]; } return typeof a! + typeof b! + first!; }
console.log(destructured(true), destructured(false));
var total = 0; function bump(by: number): void { total += by; } bump(2); bump(3); console.log(total);
let handler: () => number; const call = () => { handler = () => 5; return handler(); }; console.log(call());
let kept: { n: number }; function init(): void { kept = { n: 3 }; } init(); console.log(kept!.n, kept! === undefined);
function closureTest(): string { let late: number; const has = () => late !== undefined; const a = has(); late = 2; return \`\${a} \${has()}\`; }
console.log(closureTest());
let nul: string | null; const show = () => nul === undefined ? "undefined" : nul === null ? "null" : nul; console.log(show()); nul = null; console.log(show()); nul = "s"; console.log(show());
function given(p: number, q?: string): string { var p = p + 0; var q; if (p > 1) { var p = p * 2; } return p + "," + q + typeof q; }
console.log(given(1), given(2, "x"));
function same(p: number): number { var p: number; return p; }
console.log(same(4));
for (var k = 0; k < 2; k++) { let each: number; if (k === 1) each = k; console.log(String(each!)); }`;
    const { cpp } = compileIrSource(source, { fileName: "unset-reads.ts" });
    return expectNodeOutput(t, "unset-reads", cpp, source);
});

test("a variable read before its assignment stops the program where its value goes on as its type", (t) => {
    const source = `let count: number;
const read = (): number => count;
console.log(read());`;
    const { cpp } = compileIrSource(source, { fileName: "unset-flow.ts" });
    return t.test("the generated C++ stops", { skip: !native }, () => {
        assert.throws(
            () =>
                runGeneratedProgram(native!, "ir-emit/unset-flow", cpp, {
                    flags: OBSERVE_CONSOLE_FLAGS,
                }),
            /unset-flow\.ts:2: an absent value is used as present\./,
        );
    });
});

test("a constant many aliases away from the store that changes it prints what Node prints", (t) => {
    const steps = 120;
    const source = `
interface Row { id: number; tint: number[]; next?: Row }
interface Box { readonly row: Row; readonly at: number }
const defs: Row = { id: 4, tint: [1, 2] };
const kept: Row = { id: 5, tint: [3] };
const boxes: Box[] = [];
const byName = new Map<string, Box>();
class Shelf { constructor(readonly boxes: readonly Box[]) {} last(): Box { return this.boxes[this.boxes.length - 1]!; } }
function step0(box: Box): Box { return { ...box }; }
${Array.from({ length: steps }, (_, at) => `function step${at + 1}(box: Box): Box { return { ...step${at}(box), at: ${at} }; }`).join("\n")}
for (let at = 0; at < 50; at++) boxes.push({ row: { id: at, tint: [at], next: at % 2 ? kept : undefined }, at });
boxes.push({ row: defs, at: 1 });
for (const box of boxes) byName.set(String(box.row.id), step${steps}(box));
const far = step${steps}(new Shelf([...byName.values()]).last());
const show = (): string => JSON.stringify([defs, kept, far.at]);
console.log(show());
far.row.id += 1;
console.log(show());
const { tint } = far.row;
[tint, kept.tint].forEach((each) => each.push(9));
console.log(show(), defs.tint.length);
const swap = <T extends object>(of: T): T => Object.assign(of, { id: 7 });
console.log(swap(new Shelf(boxes).last().row) === defs, show());
byName.get("49")!.row.next!.tint[0] = -1;
console.log(show(), "x".repeat(defs.id));
`;
    const { cpp } = compileIrSource(source, { fileName: "far-aliases.ts" });
    return expectNodeOutput(t, "far-aliases", cpp, source);
});
