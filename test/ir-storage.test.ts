import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { createCompilerProgram } from "../src/compiler/program.js";
import type { IrExpression, IrLayout, IrLocal } from "../src/ir/model.js";
import { lowerProgram } from "../src/ir/frontend.js";
import { compileIrSource } from "../src/ir/compile.js";
import { spellLiteralProxies } from "../src/ir/literal-proxies.js";
import { programFlow } from "../src/ir/storage-flow.js";
import { specializeGenerics } from "../src/ir/specialize.js";
import { analyzeStorage, representationOf } from "../src/ir/storage.js";
import { walkFunction } from "../src/ir/walk.js";

/** A checked program, and the type of the first node its text names. */
function checked(source: string) {
    const fileName = resolve("ir-storage.ts");
    const { program, checker } = createCompilerProgram(source, fileName);
    const file = program.getSourceFile(fileName)!;
    const find = (text: string): ts.Node => {
        let found: ts.Node | undefined;
        const visit = (node: ts.Node): void => {
            if (!found && node.getText(file) === text) found = node;
            else ts.forEachChild(node, visit);
        };
        visit(file);
        assert.ok(found, text);
        return found;
    };
    return {
        checker,
        type: (text: string) => checker.getTypeAtLocation(find(text)),
    };
}

test("Object.assign returns its target and copies references, not source identity", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        `
const nested={n:1};
const target={};
const source={child:nested};
const result=Object.assign(target,source);
result.child;
`,
        resolve("assign.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const sites = (value: IrExpression) =>
        storage.layouts(value).map((layout) => layout.site.getText(sourceFile));
    const reads: IrExpression[] = [];
    walkFunction(ir.entry, (value) => {
        if (value.kind === "property" && value.name === "child")
            reads.push(value);
    });
    assert.equal(reads.length, 1);
    const read = reads[0]!;
    assert.ok(read.kind === "property");
    assert.deepEqual(sites(read.object), ["{}"]);
    assert.deepEqual(sites(read), ["{n:1}"]);
});

test("layouts flow through parameters, fields, array elements and callbacks", () => {
    const fileName = resolve("ir-storage.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `interface Point { x: number }
function read(at: Point): number { return at.x; }
const a = { x: 1 };
const b = { x: 2, y: 3 };
read(a); read(b);
const holder = { at: a };
holder.at;
const points: Point[] = [a];
points.map((each: Point) => each.x);
points.push(b);
`,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const layout = (text: string): IrLayout => {
        const found = ir.layouts.find(
            (each) => each.site.getText(sourceFile) === text,
        );
        assert.ok(found, text);
        return found;
    };
    const parameter = (name: string): IrLocal => {
        const found = ir.functions
            .flatMap((fn) => fn.parameters)
            .find((each) => each.local.name === name);
        assert.ok(found, name);
        return found.local;
    };
    const layoutA = layout("{ x: 1 }");
    const layoutB = layout("{ x: 2, y: 3 }");
    const layoutHolder = layout("{ at: a }");
    const heldReads: IrExpression[] = [];
    walkFunction(ir.entry, (expression) => {
        if (expression.kind === "property" && expression.name === "at")
            heldReads.push(expression);
    });
    assert.equal(heldReads.length, 1);
    const at = parameter("at");
    const ids = (layouts: readonly IrLayout[]): number[] =>
        layouts.map((each) => each.id);
    assert.deepEqual(ids(storage.layouts(at)), [layoutA.id, layoutB.id]);
    // The callback sees both the element present when it was registered
    // and the later addition to the same array's flow set.
    assert.deepEqual(ids(storage.layouts(parameter("each"))), [
        layoutA.id,
        layoutB.id,
    ]);
    assert.deepEqual(ids(storage.layouts(heldReads[0]!)), [layoutA.id]);
    assert.deepEqual(
        ids(
            storage.layouts({
                layout: layoutHolder,
                field: layoutHolder.fields[0]!,
            }),
        ),
        [layoutA.id],
    );
    // Literals of different keys held together are one native struct.
    assert.deepEqual(storage.representation(at), {
        kind: "struct",
        id: layoutA.id,
        absent: "none",
    });
    assert.deepEqual(representationOf(checker, checker.getNumberType()), {
        kind: "number",
    });
});

test("wide cyclic flows retain every distinct layout across late and overlapping edges", () => {
    const calls = Array.from(
        { length: 97 },
        (_, i) =>
            `const p${i} = { x: ${i} }; ${i % 2 ? "left" : "right"}(p${i});`,
    );
    const { program, checker, sourceFile } = createCompilerProgram(
        `interface Point { x: number }
function left(a: Point): void { if (!a.x) right(a); }
function right(b: Point): void { if (b.x) left(b); }
${calls.join("\n")}
left(p0); right(p1);
function join(p: Point) { left(p); right(p); left(p); }
join(p0); join(p32); join(p64); join(p96); join(p0);
const unrelated = { x: -1 };
`,
        resolve("wide-flow.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const expected = ir.layouts.filter((layout) =>
        /^\{ x: \d+ \}$/.test(layout.site.getText(sourceFile)),
    );
    assert.equal(expected.length, calls.length);
    for (const name of ["left", "right"]) {
        const fn = ir.functions.find((each) => each.name === name)!;
        assert.deepEqual(
            storage.layouts(fn.parameters[0]!.local).map((layout) => layout.id),
            expected.map((layout) => layout.id),
        );
    }
});

test("overlapping wide mixed groups stay native, held boxed where they mix, including a new last word", () => {
    const calls = Array.from(
        { length: 75 },
        (_, i) =>
            `const p${i} = { x: ${i} };
${i < 63 ? `first(p${i});` : ""}
${i < 45 ? `subset(p${i});` : ""}
last(p${i});`,
    );
    const { program, checker, sourceFile } = createCompilerProgram(
        `function first(a: unknown): void {}
function subset(b: unknown): void {}
function last(c: unknown): void {}
const marker = async () => 1;
first(marker); subset(marker); last(marker);
${calls.join("\n")}`,
        resolve("wide-mixed.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const report = analyzeStorage(ir, checker).report();
    assert.deepEqual(
        report.filter((line) => line.startsWith("allocation\tobject literal")),
        [],
    );
    for (const name of ["a", "b", "c"])
        assert.ok(
            report.some((line) => line.startsWith(`boxed\t${name} at `)),
            name,
        );
});

test("mixed fields hold native members boxed, including values after the conflict", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        `interface Entry { cell: unknown }
function accept(row: Entry) { return row.cell; }
function pair(row: [unknown, number]) { return row[0]; }
const a = { x: 1 }, b = { x: 2 }, c = { x: 3 };
accept({ cell: a }); accept({ cell: b }); accept({ cell: [1] }); accept({ cell: c });
const d = { x: 4 }, e = { x: 5 }, f = { x: 6 };
pair([d, 0]); pair([e, 1]); pair([[1], 2]); pair([f, 3]);`,
        resolve("mixed-slots.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const report = analyzeStorage(ir, checker).report();
    assert.deepEqual(
        report.filter((line) => line.startsWith("allocation\t")),
        [],
    );
    assert.equal(
        report.filter((line) =>
            line.endsWith("\tfield cell holds values of several kinds"),
        ).length,
        4,
    );
});

/** The places a program holds dynamically: its storage report's allocations and boxed values. */
function heldDynamically(source: string, fileName: string): string[] {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        resolve(fileName),
    );
    return analyzeStorage(lowerProgram(program, checker, sourceFile), checker)
        .report()
        .filter((line) => /^(?:allocation|boxed)\t/.test(line));
}

test("the rows a program's own iterator gives stay native, whatever makes the iterator", () => {
    for (const [iterator, use] of [
        ["", "each()"],
        ["const view = { [Symbol.iterator]: each };", "view"],
        ["const view = { [Symbol.iterator]: () => rows.values() };", "view"],
    ] as const)
        assert.deepEqual(
            heldDynamically(
                `interface Row { id: string; tint?: [number, number, number] | null }
const rows: Row[] = [{ id: "p", tint: [1, 2, 3] }, { id: "q", tint: null }];
const each = function* (): IterableIterator<Row> { for (const row of rows) yield row; };
${iterator}
let sum = 0;
for (const row of ${use}) if (row.tint) sum += row.tint[0];
for (const row of ${use}) row.tint = [sum, 0, 0];
console.log(sum, rows.length);`,
                "own-iterators.ts",
            ).filter((line) => !line.endsWith("\ta generator closure")),
            [],
            iterator,
        );
});

test("the arrays a clustered light shares with its program stay native", () => {
    assert.deepEqual(
        heldDynamically(
            `import { createClusteredLightContainer, createClusteredPointLight, createClusteredSpotLight } from "babylon-lite";
const glow: { diffuse: [number, number, number] }[] = [{ diffuse: [1, 0.5, 0.25] }, { diffuse: [0.25, 0.5, 1] }];
const off: [number, number, number] = [0, -1000, 0];
const container = createClusteredLightContainer({ horizontalTiles: 16 });
const lamp = createClusteredPointLight(container, { position: [0, 1, 0], diffuse: glow[1]!.diffuse, range: 1 });
const spot = createClusteredSpotLight(container, { position: off, diffuse: [1, 1, 1], direction: [0, -1, 0] });
lamp.position[0] = 4;
lamp.position = off;
spot.range = glow[0]!.diffuse[1] + off[1];`,
            "clustered-arrays.ts",
        ),
        [],
    );
});

test("the lanes of an array a clustered light gives back may be empty", () => {
    const loop = (position: string): string =>
        compileIrSource(
            `import { createClusteredLightContainer, createClusteredPointLight, createEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const place: [number, number, number] = [1, 2, 3];
    const lamp = createClusteredPointLight(createClusteredLightContainer({}), { position: ${position}, diffuse: [1, 1, 1] });
    const whole = lamp.position as number[];
    whole.length = 1;
    lamp.position[2] = 4;
    for (const each of place) console.log(each === undefined, engine !== null);
}
main().catch(console.error);`,
            { fileName: "clustered-lanes.ts" },
        ).cpp;
    assert.match(loop("place"), /std::optional<double> l\d+_each = /);
    assert.match(loop("[1, 2, 3]"), / double l\d+_each = /);
});

test("a union of primitives is a native variant; an untagged mix is dynamic; a nullable object keeps its absence", () => {
    const { checker, type } = checked(`
        declare const primUnion: string | number;
        declare const mixed: string | { x: number };
        declare const maybe: { x: number } | undefined;
        declare const list: number[] | null;
        declare const callback: (value: number) => string;
        console.log(primUnion, mixed, maybe, list, callback);
    `);
    assert.deepEqual(representationOf(checker, type("primUnion")), {
        kind: "variant",
        members: [{ kind: "number" }, { kind: "string" }],
        absent: "none",
    });
    assert.deepEqual(representationOf(checker, type("mixed")), {
        kind: "dynamic",
    });
    assert.deepEqual(representationOf(checker, type("maybe")), {
        kind: "object",
        absent: "undefined",
    });
    assert.deepEqual(representationOf(checker, type("list")), {
        kind: "array",
        element: { kind: "number" },
        absent: "null",
    });
    assert.deepEqual(representationOf(checker, type("callback")), {
        kind: "function",
        parameters: [{ kind: "number" }],
        result: { kind: "string" },
        absent: "none",
    });
});
test("a store of an undefined constant is held dynamic, whatever its place's type", () => {
    const fileName = resolve("ir-storage.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `class Counter {
    readonly id: number;
    constructor() { this.id = 1; }
}
new Counter();
`,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const stores: string[] = [];
    for (const fn of ir.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "assign" &&
                expression.value.kind === "constant" &&
                expression.value.value === undefined
            )
                stores.push(storage.representation(expression).kind);
        });
    // The declared field's first value, before the constructor stores 1.
    assert.deepEqual(stores, ["dynamic"]);
});

test("holds natively what the program keeps to itself: literals, arrays, maps, typed arrays and class instances", () => {
    const fileName = resolve("ir-storage.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `interface Point { x: number; y: number }
class Grid {
    readonly cells = new Uint8Array(16);
    readonly names = new Map<string, Point>();
    at(index: number): number { return this.cells[index]!; }
}
const points: Point[] = [{ x: 1, y: 2 }];
const grid = new Grid();
grid.names.set("a", points[0]!);
const shown = { label: "points" };
console.log(grid.at(1), points.length, shown);
`,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const held = (name: string) => {
        const found = ir.entry.locals.find((each) => each.name === name);
        assert.ok(found, name);
        return storage.representation(found);
    };
    const grid = ir.classes.find((cls) => cls.name === "Grid")!;
    const instances = storage.instances(grid);
    assert.equal(instances.kind, "struct");
    // Its fields: a typed array of bytes, a map of strings to the points.
    const fields =
        instances.kind === "struct"
            ? storage
                  .nativeStructs()
                  .find((struct) => struct.id === instances.id)!
                  .fields.map((field) => field.representation.kind)
            : [];
    assert.deepEqual(fields, ["typed-numbers", "typed-map"]);
    const points = held("points");
    assert.equal(points.kind, "typed-array");
    assert.equal(
        points.kind === "typed-array" ? points.element.kind : undefined,
        "struct",
    );
    // One a library operation reads is boxed there, native elsewhere.
    assert.equal(held("shown").kind, "struct");
});

test("holds a closure only called and handed on as its cells; others are boxed", () => {
    const fileName = resolve("ir-storage.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `function visit(n: number, at: (i: number) => number): number {
    let total = 0;
    for (let i = 0; i < n; i++) total += at(i);
    return total;
}
function either(f: (i: number) => number): number {
    return f(1);
}
function factorial(n: number): number {
    const step = (k: number): number => (k <= 1 ? 1 : k * step(k - 1));
    return step(n);
}
const scale = 3;
const at = (i: number) => i * scale;
const shown = (i: number) => i + 1;
console.log(visit(4, at), either(shown), either((i) => i), shown, factorial(3));
`,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const parameter = (name: string) =>
        storage.representation(
            ir.functions.find((fn) => fn.name === name)!.parameters.at(-1)!
                .local,
        ).kind;
    // One closure, only called and handed on: its cells, called directly.
    assert.equal(parameter("visit"), "closure");
    const step = ir.functions
        .find((fn) => fn.name === "factorial")!
        .locals.find((local) => local.name === "step")!;
    // A closure its own cell holds has no type of its own.
    assert.notEqual(storage.representation(step).kind, "closure");
    // Two closures reach one parameter, and one is read as a value.
    assert.notEqual(parameter("either"), "closure");
});

test("a function reference may take a group of other callbacks but not its own group", () => {
    for (const recursive of [true, false]) {
        const { program, checker, sourceFile } = createCompilerProgram(
            `type Items = ${recursive ? "Step[]" : "Array<() => number>"};
type Step = (values: Items) => number;
const first: Step = (values) => values.length;
const second: Step = (values) => values.length + 1;
function run(op: Step, items: Items): number { return op(items) + op(items); }
console.log(run(first, [${recursive ? "first, second" : "() => 3, () => 4"}]),
            run(second, [${recursive ? "second, first" : "() => 5, () => 6"}]));`,
            resolve("callback-groups.ts"),
        );
        const ir = lowerProgram(program, checker, sourceFile);
        const storage = analyzeStorage(ir, checker);
        const run = ir.functions.find((fn) => fn.name === "run")!;
        assert.deepEqual(
            run.parameters.map(
                ({ local }) => storage.representation(local).kind,
            ),
            recursive
                ? ["dynamic", "dynamic"]
                : ["function-ref", "typed-array"],
        );
    }
});

test("reports why storage holds each value dynamically", () => {
    const fileName = resolve("ir-storage.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `type Spec = (number | RegExp)[];
const specs: Spec[] = [[1, /a/], [2, /b/]];
const label: string | RegExp = Math.random() > 0.5 ? "x" : /a/;
const point = { x: 1 };
const kept: unknown = Math.random() > 0.5 ? point : [1];
console.log(specs.length, label, point.x, kept === point);
`,
        fileName,
    );
    const report = analyzeStorage(
        lowerProgram(program, checker, sourceFile),
        checker,
    ).report();
    const shown = report.join("\n");
    // An array mixing primitives and objects has no one native element kind.
    assert.match(
        shown,
        /^allocation\tarray at ir-storage\.ts:2:24\tits elements are of no one native kind: stored .*$/m,
    );
    // A local's type mixing an untracked library object with a primitive.
    assert.match(
        shown,
        /^local\tlabel at ir-storage\.ts:3:7\tits type, string \| RegExp$/m,
    );
    // An object held beside values of other kinds, boxed there.
    assert.match(
        shown,
        /^boxed\tkept at ir-storage\.ts:5:7: object literal at ir-storage\.ts:4:15 and 1 more\theld in a variant whose type is any or unknown$/m,
    );
});

test("keeps WeakMap keys/values, 3-arg typed fill, dynamic typed set, optional-chain structs, and container lengths native", () => {
    const fileName = resolve("ir-storage-native-opt.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `class CacheEntry {
    score = 0;
    bump(delta: number): number {
        this.score += delta;
        return this.score;
    }
}
const stateCache = new WeakMap<object, CacheEntry>();
const state = { id: 1, buf: new Float32Array(6) };
function touch(s: { id: number; buf: Float32Array }): number {
    let entry = stateCache.get(s);
    if (!entry) {
        entry = new CacheEntry();
        stateCache.set(s, entry);
    }
    return entry.bump(s.id);
}
const dynamicSource: Float32Array = JSON.parse("[1, 2]") as Float32Array;
state.buf.fill(7, 1, 4);
state.buf.set(dynamicSource, 2);
const maybeList: number[] | null = Math.random() > 0.5 ? [10, 20] : null;
const kept = maybeList ?? undefined;
const dynArr: number[] = JSON.parse("[1, 2, 3]") as number[];
const len = dynArr.length;
console.log(touch(state), state.buf[0], kept?.length, len);
`,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const localRep = (name: string) => {
        const found = ir.functions
            .flatMap((fn) => fn.locals)
            .find((local) => local.name === name);
        assert.ok(found, `local ${name} should exist`);
        return storage.representation(found);
    };
    const cacheRep = localRep("stateCache");
    assert.equal(cacheRep.kind, "typed-map");
    assert.equal(cacheRep.weak, true);
    assert.equal(localRep("state").kind, "struct");
    assert.equal(storage.instances(ir.classes[0]!).kind, "struct");
    assert.equal(localRep("len").kind, "number");
});

function checkReturnKinds(
    source: string,
    expected: Record<string, "dynamic" | "number" | "handle">,
) {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        resolve("ir-storage-returns.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    for (const [name, kind] of Object.entries(expected)) {
        const fn = ir.functions.find((item) => item.name === name);
        assert.ok(fn, name);
        const rep = storage.representation(fn);
        assert.equal(rep.kind, "function");
        assert.equal(rep.result.kind, kind, name);
    }
}

test("recursive return summaries distinguish unchecked and numeric cycles", () => {
    checkReturnKinds(
        `
function sample(data: Float32Array, i: number) {
    let current = 1;
    function first(n: number): number {
        if (n > 0) return second(n - 1);
        return current;
    }
    function second(n: number): number { return first(n); }
    function safe(n: number): number {
        return n > 0 ? again(n - 1) : 1;
    }
    function again(n: number): number { return safe(n); }
    const before = first(1);
    current = data[i];
    console.log(before, second(1), safe(1), again(2));
}
sample(new Float32Array([3]), 1);
`,
        {
            second: "dynamic",
            first: "dynamic",
            safe: "number",
            again: "number",
        },
    );
});

test("handle return summaries follow captured locals and named and computed field writes", () => {
    checkReturnKinds(
        `
function sample(pool: HTMLElement[], index: number, key: "left" | "right") {
    const start: HTMLElement = document.createElement("span");
    let current = start;
    const state = { plain: start, left: start, right: start, stable: start };
    function local() { return current; }
    function named() { return state.plain; }
    function keyed() { return state.left; }
    function stable() { return state.stable; }
    const before = local();
    current = pool[index];
    state.plain = pool[index];
    state[key] = pool[index];
    console.log(before, local(), named(), keyed(), stable());
}
sample([], 1, "left");
`,
        {
            local: "dynamic",
            named: "dynamic",
            keyed: "dynamic",
            stable: "handle",
        },
    );
});

test("unchecked element reads from native closure arrays preserve optional absence", () => {
    const fileName = resolve("ir-storage-unchecked-closure.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `const layers: Array<() => number> = [];
function register(seed: number): void {
    layers.push(() => seed + 1);
}
function runTop(): number {
    const top = layers[layers.length - 1];
    if (!top) return 0;
    return top();
}
register(41);
console.log(runTop());
`,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const top = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "top");
    assert.ok(top, "local top should exist");
    const rep = storage.representation(top);
    assert.equal(rep.kind, "optional");
    assert.equal(rep.absent, "undefined");
});

test("unchecked element reads from native nested arrays unwrap cleanly on element, length, method, and loop uses", () => {
    const fileName = resolve("ir-storage-unchecked-nested-array.ts");
    const source = `function mergeRanges(holes: readonly [number, number][]): [number, number][] {
    const merged: [number, number][] = [];
    for (const h of holes) {
        const last = merged[merged.length - 1];
        if (last && h[0] <= last[1] + 1e-4) {
            last[1] = Math.max(last[1], h[1]);
        } else {
            merged.push([h[0], h[1]]);
        }
    }
    const tail = merged[merged.length - 1];
    if (tail && tail.length > 0) {
        let sum = 0;
        for (const v of tail) sum += v;
        if (sum > 0) tail.push(sum);
    }
    return merged;
}
const out = mergeRanges([[0, 2], [1, 4], [6, 7]]);
console.log(out.length, out[0]![1]);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const last = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "last");
    assert.ok(last, "local last should exist");
    const rep = storage.representation(last);
    assert.equal(rep.kind, "optional");
    assert.equal(rep.absent, "undefined");
    const emitted = compileIrSource(source, { fileName });
    assert.match(emitted.cpp, /present_optional\(/);
});

test("unchecked element reads of nested native arrays in nullish coalescing emit native_element_optional", () => {
    const fileName = resolve("ir-storage-nested-array-nullish.ts");
    const source = `function resolveShift(shifts: number[][], i: number): number {
    const applied = shifts[i] ?? [0, 0, 0, 0];
    applied[0] = 1;
    return applied[0] + applied[3];
}
const empty: number[][] = [];
if (Math.random() < 0) empty.push([0, 0, 0, 0]);
console.log(resolveShift(empty, 0));
`;
    const emitted = compileIrSource(source, { fileName });
    assert.match(emitted.cpp, /bbl::ir::native_element_optional\(/);
    assert.doesNotMatch(
        emitted.cpp,
        /bbl::js::array_index_checked\([^)]*shifts/,
    );
});

test("handle locals initialized from unchecked array reads stay dynamic until guarded", () => {
    const fileName = resolve("ir-storage-unchecked-handle-local.ts");
    const source = `import { createBox, createEngine, type Mesh } from "babylon-lite";
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const pool: Mesh[] = [];
function acquire(index: number): Mesh {
    let mesh = pool[index];
    if (!mesh) {
        mesh = createBox(engine, 1);
        pool.push(mesh);
    }
    return mesh;
}
console.log(acquire(0).name);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const mesh = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "mesh");
    assert.ok(mesh, "local mesh should exist");
    assert.equal(storage.representation(mesh).kind, "dynamic");
    const emitted = compileIrSource(source, { fileName });
    assert.doesNotMatch(
        emitted.cpp,
        /bbl::MeshHandle\s+\w*mesh\s*=\s*bbl::ir::unbox_engine/,
    );
    assert.doesNotMatch(
        emitted.cpp,
        /bbl::ir::unbox_engine<bbl::MeshHandle>\(\s*bbl::ir::element\(/,
    );
});

test("an array read at a number not yet known to be held as one stays native", () => {
    const { cpp } = compileIrSource(
        `const candidates = { list: new Int32Array([4, 5]), from: 0 };
function narrowed(on: boolean): typeof candidates | null {
    return on ? candidates : null;
}
function total(on: boolean): number {
    const found = narrowed(on);
    const list = found ? found.list : null;
    let sum = 0;
    for (let k = found ? found.from : 0; k < 2; k++) sum += list ? list[k]! : k;
    return sum;
}
console.log(total(true), total(false));
`,
        { fileName: resolve("ir-storage-number-typed-key.ts") },
    );
    assert.doesNotMatch(cpp, /box_native\(/);
    assert.doesNotMatch(cpp, /element_in\(/);
});

test("a value that is an object literal or an engine object holds the literal boxed", () => {
    const emitted = compileIrSource(
        `import { createEngine, type EngineContext } from "babylon-lite";
interface Size { width: number; height: number }
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
function area(target: EngineContext, given?: Size | EngineContext): number {
    const size = given ?? target;
    return ("canvas" in size) ? 0 : (size as Size).width * (size as Size).height;
}
console.log(area(engine, { width: 3, height: 4 }), area(engine));
`,
        { fileName: resolve("ir-storage-literal-or-engine.ts") },
    );
    assert.match(emitted.cpp, /bbl::ir::box_native\(/);
});

test("engine handle property reads on dynamically held handle fields stay native without box/unbox round-trips", () => {
    const fileName = resolve("ir-storage-dynamic-handle-field.ts");
    const source = `import { createBox, createEngine, type Material, type Mesh } from "babylon-lite";
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const seed: unknown = JSON.parse("null");
const dynamicHolder = { material: seed as Material, mesh: seed as Mesh };
const entries: unknown = JSON.parse("[]");
function pickMaterial(entry: { mesh: Mesh; kind: string }): Material | undefined {
    const mat = entry.mesh.material;
    if (entry.kind === "shader") return mat;
    return undefined;
}
const first = (entries as Array<{ mesh: Mesh; kind: string }>)[0] ?? { mesh: createBox(engine, 1), kind: "silhouette" };
console.log(Boolean(dynamicHolder.material), Boolean(pickMaterial(first)));
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const mat = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "mat");
    assert.ok(mat, "local mat should exist");
    assert.equal(storage.representation(mat).kind, "handle");
    const emitted = compileIrSource(source, { fileName });
    assert.doesNotMatch(
        emitted.cpp,
        /bbl::MaterialHandle\s+\w*mat\s*=\s*bbl::ir::unbox_engine/,
    );
});

test("native WeakMap accepts engine handle keys without escaping its stored structs", () => {
    const fileName = resolve("ir-storage-weakmap-engine-key.ts");
    const source = `import { createBox, createEngine, type Mesh } from "babylon-lite";
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const ranges = new WeakMap<Mesh, { count: number }>();
const mesh = createBox(engine, 1);
ranges.set(mesh, { count: 4 });
const got = ranges.get(mesh);
console.log(got ? got.count : 0, ranges.has(mesh));
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const ranges = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "ranges");
    assert.ok(ranges, "local ranges should exist");
    const rep = storage.representation(ranges);
    assert.equal(rep.kind, "typed-map");
    assert.equal(rep.weak, true);
    const emitted = compileIrSource(source, { fileName });
    assert.match(emitted.cpp, /bbl::ir::native_weak_map_set\(/);
    assert.match(emitted.cpp, /bbl::ir::weak_key_identity\(/);
});

test("closed-set interface method dispatch keeps native struct arguments unboxed and avoids class-this pollution", () => {
    const fileName = resolve("ir-storage-closed-interface-dispatch.ts");
    const source = `interface SimState {
    xs: Float32Array;
    count: number;
}
interface Driver {
    step(state: SimState, dt: number): number;
}
class RealDriver implements Driver {
    accum = 0;
    step(state: SimState, dt: number): number {
        this.accum += dt;
        state.xs[0] = (state.xs[0] ?? 0) + this.accum;
        state.count += 1;
        return this.accum;
    }
}
const mockDriver: Driver = {
    step(state: SimState, dt: number): number {
        state.xs[0] = (state.xs[0] ?? 0) + dt * 2;
        state.count += 1;
        return dt * 2;
    },
};
function runAll(drivers: Driver[], state: SimState, dt: number): number {
    let total = 0;
    for (const driver of drivers) total += driver.step(state, dt);
    return total;
}
const state: SimState = { xs: new Float32Array(2), count: 0 };
const total = runAll([new RealDriver(), mockDriver], state, 1.5);
console.log(total, state.xs[0], state.count);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const stateLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "state");
    assert.ok(stateLocal, "local state should exist");
    assert.equal(storage.representation(stateLocal).kind, "struct");
    const report = storage.report().join("\n");
    assert.doesNotMatch(report, /reshaped.*accum/);
    const emitted = compileIrSource(source, { fileName });
    // Each member of the set by its own struct: no method looked up by name.
    assert.match(
        emitted.cpp,
        /std::visit\(\[&\]\(const auto& object\) -> double \{[^\n]*return f\d+_RealDriver_step\(object, /,
    );
    assert.doesNotMatch(
        emitted.cpp,
        /(?:call_method|resolve_method|calls_tagged_closure|make_tagged_closure)\b/,
    );
});

test("lowers non-empty Record<string, V> to native Dictionary, arrow-this classes to structs, and dynamic array HOFs to direct lambdas", () => {
    const fileName = "d1-unboxing.ts";
    const source = `
const LABELS: Record<string, string> = {
    hello: "world",
    bye: "moon",
};
function lookup(k: string): string {
    return LABELS[k] ?? k;
}

class Counter {
    total = 0;
    addAll(xs: number[]): number {
        const bump = (n: number): void => {
            this.total += n;
        };
        for (const x of xs) bump(x);
        return this.total;
    }
}

function mapMixed(items: unknown[]): unknown[] {
    return items
        .filter((x) => x !== null)
        .map((x) => x);
}

const c = new Counter();
console.log(lookup("hello"), c.addAll([1, 2, 3]), mapMixed([1, null, "a"]).length);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const labelsLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "LABELS");
    assert.ok(labelsLocal, "LABELS should exist");
    assert.equal(storage.representation(labelsLocal).kind, "typed-dictionary");
    const cLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "c");
    assert.ok(cLocal, "c should exist");
    assert.equal(storage.representation(cLocal).kind, "struct");

    const emitted = compileIrSource(source, { fileName });
    assert.match(emitted.cpp, /bbl::js::Dictionary<std::string, std::string>/);
    assert.match(
        emitted.cpp,
        /bbl::js::DictionaryLiteral<std::string, [^>]*>\(2u\)/,
    );
    assert.match(emitted.cpp, /bbl::ir::array_filter\([^;]*\[&\]\(/);
    assert.match(emitted.cpp, /bbl::ir::array_map\(/);
    assert.doesNotMatch(emitted.cpp, /make_closure/);
});

test("lowers nullable engine handles to std::optional without boxing and hoists stylesheet unbox once", () => {
    const source = `
const a = document.getElementById("a");
const b = document.querySelector(".b");
const host = document.createElement("div");
const child = document.createElement("span");
if (a) {
    console.log(host.contains(b));
    host.insertBefore(child, b);
}
function applyStyle(css: string) {
    let style = document.getElementById("s") as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement("style");
    }
    style.textContent = css;
}
applyStyle(".a{color:red}.b{color:blue}");
applyStyle(".c{color:green}.d{color:white}");
// Two static sheet writes on an optional HTMLStyleElement in the same block must not redefine bbl_style_el.
const st = document.getElementById("st") as HTMLStyleElement | null;
if (st) {
    st.textContent = ".x{color:red}.y{color:blue}";
    st.textContent = ".z{color:green}.w{color:black}";
}
// Disjoint optional === must evaluate RHS side effects eagerly.
let calls = 0;
function getOther(): string | null { calls++; return null; }
console.log(a === getOther(), calls);
`;
    const emitted = compileIrSource(source, {
        fileName: "optional-handles-d2.ts",
    });
    assert.match(emitted.cpp, /std::optional<bbl::UiElementRef>/);
    assert.match(emitted.cpp, /bbl::ir::truthy_optional_engine\(/);
    assert.match(emitted.cpp, /\.value_or\(bbl::UiElementRef\{\}\)/);
    assert.match(
        emitted.cpp,
        /\{ const auto bbl_style_el = bbl::ir::present_optional\(bbl_target,/,
    );
    assert.match(
        emitted.cpp,
        /\{ const auto bbl_style_el = bbl::ir::present_optional\(g\d+_st/,
    );
    assert.match(
        emitted.cpp,
        /f2_getOther\(\);.*!t\d+\.has_value\(\) && !t\d+\.has_value\(\)/,
    );
    assert.doesNotMatch(emitted.cpp, /unbox_engine<bbl::UiElementRef>/);
    assert.doesNotMatch(emitted.cpp, /nullable_engine\(/);
});

test("keeps fixed-field structs native across Object.assign and Object.entries", () => {
    const fileName = "native-assign-entries-d3.ts";
    const source = `
function makeState() {
    return { x: 1, y: 2, label: "idle" };
}
const state = makeState();
Object.assign(state, makeState());
const packed = { u0: [1, 2, 3, 4], u1: [5, 6, 7, 8] };
for (const [k, v] of Object.entries(packed)) {
    console.log(k, v);
}
console.log(state.x, state.y, state.label, packed.u0[0]);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const stateLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "state");
    assert.ok(stateLocal, "state should exist");
    assert.equal(storage.representation(stateLocal).kind, "struct");
    const packedLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "packed");
    assert.ok(packedLocal, "packed should exist");
    assert.equal(storage.representation(packedLocal).kind, "struct");

    const emitted = compileIrSource(source, { fileName });
    assert.doesNotMatch(emitted.cpp, /bbl::ir::object_assign\(/);
    assert.doesNotMatch(emitted.cpp, /bbl::ir::object_entries\(/);
    assert.match(emitted.cpp, /->f0_x = /);
    assert.match(emitted.cpp, /->f0_u0/);

    // Edge cases: mixed dynamic target field, await arguments, and double-optional source.
    const edgeSource = `
interface Box { a: string | number[]; }
const dst: Box = { a: "hi" };
const src = { a: [1, 2] };
Object.assign(dst, src);

async function assignAsync() {
    const a = { n: 1 };
    const b = { n: 2 };
    const getA = async () => a;
    const getB = async () => b;
    const merged = Object.assign(await getA(), await getB());
    console.log(merged.n);
}
let maybeSrc: { n: number } | null | undefined = Math.random() > 0.5 ? { n: 3 } : null;
if (Math.random() > 0.8) maybeSrc = undefined;
const target = { n: 0 };
Object.assign(target, maybeSrc);
console.log(dst.a, target.n);
void assignAsync();
`;
    const edgeEmitted = compileIrSource(edgeSource, {
        fileName: "native-assign-edges-d3.ts",
    });
    // The source's list stays native: its copy into a dynamic field is boxed.
    assert.match(edgeEmitted.cpp, /js::Array<double> f0_a;/);
    assert.match(edgeEmitted.cpp, /->f0_a = bbl::ir::box_native\(t\d+->f0_a\)/);
    assert.match(edgeEmitted.cpp, /t\d+\.has_value\(\) && \(\*t\d+\)/);

    // Unsafe Object.assign sources (spread literal, mixed tracked+untracked, top/generic types)
    // must mark target as reshaped so dynamic shape-slot reads are NOT emitted.
    const unsafeSource = `
const tSpread = { x: 1 };
const extra: { x: number } = { x: 2, y: 3 } as { x: number };
const spreadSrc = { ...extra };
Object.assign(tSpread, spreadSrc);

const tMixed = { x: 1 };
const ext = JSON.parse('{"x":2,"extra":9}') as { x: number };
const mixedSrc: { x: number } = Math.random() > 0.5 ? { x: 2 } : ext;
Object.assign(tMixed, mixedSrc);

const tTop = { x: 1 };
const topSrc: {} = Math.random() > 0.5 ? { x: 2 } : { x: 2, z: 4 };
Object.assign(tTop, topSrc);

console.log(tSpread.x, tMixed.x, tTop.x);
`;
    const unsafeEmitted = compileIrSource(unsafeSource, {
        fileName: "unsafe-assign-reshape-d3.ts",
    });
    assert.doesNotMatch(unsafeEmitted.cpp, /bbl::ir::field\(/);
});

test("keeps functions and their struct parameters native when only inspected via Object.entries", () => {
    const fileName = "never-called-dynamically-d4.ts";
    const source = `
const STRIDE = 8;
const OFF_X = 0;
interface SimState { x: number; z: number; }
function stepIdle(state: SimState, dt: number): number {
    state.x += dt;
    return state.x + state.z;
}
const ns = { STRIDE, OFF_X, stepIdle };
function digestTable(table: Record<string, unknown>): string {
    return Object.entries(table)
        .filter(([, value]) => typeof value === "number")
        .map(([name, value]) => \`\${name}=\${value}\`)
        .sort()
        .join(";");
}
const sim: SimState = { x: 1, z: 2 };
console.log(stepIdle(sim, 0.5), digestTable(ns));
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const simLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "sim");
    assert.ok(simLocal, "sim should exist");
    assert.equal(storage.representation(simLocal).kind, "struct");
    const stepIdleFn = ir.functions.find((fn) => fn.name === "stepIdle");
    assert.ok(stepIdleFn, "stepIdle should exist");
    assert.equal(storage.neverCalledDynamically(stepIdleFn), true);

    const emitted = compileIrSource(source, { fileName });
    assert.match(emitted.cpp, /double f\d+_stepIdle\(.*Ref<native_/);
    assert.match(
        emitted.cpp,
        /Non-dynamically-called closure invoked dynamically/,
    );

    // Negative cases: ALL indirect/implicit invocation paths MUST NOT mark neverCalledDynamically.
    const invokedSource = `
interface S { v: number; }
function viaEntries(s: S): number { return s.v + 1; }
function viaToString(): string { return "ok"; }
function viaFindLastIndex(s: S): number { return s.v; }
function viaThirdParam(s: S): number { return s.v; }
function viaMapKey(s: S): number { return s.v; }
function viaSetIter(s: S): number { return s.v; }
function viaEntriesPush(s: S): number { return s.v; }
function viaEntriesWrite(s: S): number { return s.v; }
function viaEntriesArr(s: S): number { return s.v; }
function viaDictToString(): S { return { v: 1 }; }
function viaAsyncReturn(s: S): number { return s.v; }
function viaConcatTupleCast(s: S): number { return s.v; }
function viaReshapedProp(s: S): number { return s.v; }

const t1 = { viaEntries };
for (const [, val] of Object.entries(t1)) {
    if (typeof val === "function") (val as (s: S) => number)({ v: 1 });
}
const t2 = { toString: viaToString };
console.log(String(t2));

[viaFindLastIndex].findLastIndex((fn) => { fn({ v: 1 }); return true; });
[viaThirdParam].forEach((_el, i, arr) => { arr[i]!({ v: 1 }); });

const m = new Map<(s: S) => number, number>();
m.set(viaMapKey, 1);
for (const k of m.keys()) k({ v: 1 });

const set = new Set<(s: S) => number>();
set.add(viaSetIter);
const it = set.values();
for (const fn of it) fn({ v: 1 });

const e1 = Object.entries({ a: 1 } as Record<string, unknown>);
e1.push(["b", viaEntriesPush]);
for (const [, v] of e1) if (typeof v === "function") (v as (s: S) => number)({ v: 1 });

const e2 = Object.entries({ a: 1 } as Record<string, unknown>);
e2[0]![1] = viaEntriesWrite;
(e2[0]![1] as (s: S) => number)({ v: 1 });

for (const [, v] of Object.entries([viaEntriesArr])) (v as (s: S) => number)({ v: 1 });

const dict: Record<string, unknown> = {};
const k = "toString";
dict[k] = viaDictToString;
console.log(String(dict));

async function getAsyncFn() { return viaAsyncReturn; }
void getAsyncFn().then((f) => f({ v: 1 }));

const tupObj = { f: viaConcatTupleCast } as unknown as [(s: S) => number];
const cat = ([] as unknown[]).concat(tupObj);
((cat[0] as unknown) as { f: (s: S) => number }).f({ v: 1 });

const reshapedObj = { a: 1 };
(reshapedObj as unknown as { extra: (s: S) => number }).extra = viaReshapedProp;
for (const [, v] of Object.entries(reshapedObj)) {
    if (typeof v === "function") (v as (s: S) => number)({ v: 1 });
}
`;
    const neg = createCompilerProgram(
        invokedSource,
        "invoked-dynamically-d4.ts",
    );
    const negIr = lowerProgram(neg.program, neg.checker, neg.sourceFile);
    const negStorage = analyzeStorage(negIr, neg.checker);
    for (const name of [
        "viaEntries",
        "viaToString",
        "viaFindLastIndex",
        "viaThirdParam",
        "viaMapKey",
        "viaSetIter",
        "viaEntriesPush",
        "viaEntriesWrite",
        "viaEntriesArr",
        "viaDictToString",
        "viaAsyncReturn",
        "viaConcatTupleCast",
        "viaReshapedProp",
    ]) {
        const found = negIr.functions.find((f) => f.name === name);
        assert.ok(found, `${name} should exist`);
        assert.equal(
            negStorage.neverCalledDynamically(found),
            false,
            `${name} MUST NOT be marked neverCalledDynamically`,
        );
    }
});

test("ignores unreachable namespace exports and lowers Array.from({ length }, fn) natively", () => {
    const fileName = "unreachable-and-array-from-d5.ts";
    const source = `
interface SimState { x: number; items: { id: number }[]; }
function liveHelper(state: SimState): number {
    return state.x + state.items.length;
}
function deadExport(state: SimState): number {
    return liveHelper(state) + 1;
}
const ns = { STRIDE: 4, liveHelper, deadExport };
const digest = Object.entries(ns)
    .filter(([, v]) => typeof v === "number")
    .map(([k, v]) => \`\${k}=\${v}\`)
    .join(";");
const items = Array.from({ length: 4 }, (_, i) => ({ id: i }));
const state: SimState = { x: 10, items };
console.log(liveHelper(state), digest);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const stateLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "state");
    assert.ok(stateLocal, "state should exist");
    assert.equal(storage.representation(stateLocal).kind, "struct");
    const itemsLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "items");
    assert.ok(itemsLocal, "items should exist");
    assert.equal(storage.representation(itemsLocal).kind, "typed-array");
    const deadFn = ir.functions.find((f) => f.name === "deadExport")!;
    const liveFn = ir.functions.find((f) => f.name === "liveHelper")!;
    assert.equal(storage.reachable(deadFn), false);
    assert.equal(storage.reachable(liveFn), true);

    const emitted = compileIrSource(source, { fileName });
    assert.match(emitted.cpp, /Unreachable function invoked/);
    assert.match(emitted.cpp, /double f\d+_liveHelper\(.*Ref<native_/);
    assert.doesNotMatch(emitted.cpp, /bbl::ir::array_from\(/);

    // Non-double length operand in Array.from({ length }, fn) must convert to number.
    const dynLenEmitted = compileIrSource(
        `
const raw: unknown = 3;
const arr = Array.from({ length: raw as number }, (_, i) => i + 1);
console.log(arr.length);
`,
        { fileName: "array-from-dynamic-length-d5.ts" },
    );
    assert.match(dynLenEmitted.cpp, /bbl::ir::native_from_length\(/);
    assert.match(dynLenEmitted.cpp, /bbl::ir::to_number\(/);

    // Mutable optional closure (`let cancel; cancel = ...; cancel?.()`),
    // namespace method calls (`ns.liveMethod()`), private static methods /
    // private closure fields, and static `this.<name>` reads must stay reachable.
    const reachSource = `
interface State { n: number; }
function viaNs(s: State): number { return s.n + 1; }
function viaStaticThis(s: State): number { return s.n + 2; }
function viaClassName(s: State): number { return s.n + 6; }
function viaPrivateField(s: State): number { return s.n + 3; }
class PrivAndStatic {
    #cb: (s: State) => number;
    constructor() { this.#cb = viaPrivateField; }
    run(s: State): number { return this.#cb(s); }
    static #privStatic(s: State): number { return s.n + 4; }
    static fn = viaStaticThis;
    static invoke(s: State): number {
        const g = () => this.fn(s);
        return g() + PrivAndStatic.#privStatic(s);
    }
}
class ValClass {
    static fn = viaClassName;
}
const ns = { STRIDE: 1, viaNs };
const digest = Object.entries(ns).filter(([, v]) => typeof v === "number").length;
let cancel: (() => void) | undefined;
cancel = function cancelImpl() { console.log(digest); };
cancel?.();
const ps = new PrivAndStatic();
console.log(ns.viaNs({ n: 5 }), ps.run({ n: 5 }), PrivAndStatic.invoke({ n: 5 }), ValClass.fn({ n: 5 }));
`;
    const reachProg = createCompilerProgram(
        reachSource,
        "reachable-edges-d5.ts",
    );
    const reachIr = lowerProgram(
        reachProg.program,
        reachProg.checker,
        reachProg.sourceFile,
    );
    const reachStorage = analyzeStorage(reachIr, reachProg.checker);
    for (const name of [
        "viaNs",
        "cancelImpl",
        "viaStaticThis",
        "viaClassName",
        "viaPrivateField",
        "#privStatic",
    ]) {
        const found = reachIr.functions.find(
            (f) => f.name === name || f.name.endsWith(name),
        );
        assert.ok(found, `${name} should exist`);
        assert.equal(
            reachStorage.reachable(found),
            true,
            `${name} MUST be reachable`,
        );
    }
});

test("keeps escaped native-class constructor closed unless dynamically constructed or leaked", () => {
    const fileName = "closed-class-constructor-d5.ts";
    const source = `
interface Sim { count: number; pos: Float32Array; }
interface Env { score(sim: Sim, idx: number): number; }
class PairBox {
    private readonly cache: Float32Array;
    constructor(sim: Sim) {
        this.cache = new Float32Array(sim.pos.length);
    }
    score(sim: Sim, idx: number): number {
        return sim.pos[idx]! + this.cache[idx]! + sim.count;
    }
    touch(sim: Sim): number {
        return sim.count;
    }
}
const fallbackEnv: Env = {
    score: (sim, idx) => sim.pos[idx]! + sim.count,
};
const boxes = new WeakMap<Sim, PairBox>();
function getEnv(sim: Sim, useBox: boolean): Env {
    let box = boxes.get(sim);
    if (!box) {
        box = new PairBox(sim);
        boxes.set(sim, box);
    }
    return useBox ? box : fallbackEnv;
}
const sim: Sim = { count: 2, pos: new Float32Array(4) };
const env = getEnv(sim, true);
console.log(env.score(sim, 0), boxes.get(sim)?.touch(sim) ?? 0);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const simLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "sim");
    assert.ok(simLocal, "sim should exist");
    assert.equal(storage.representation(simLocal).kind, "struct");
    const pairClass = ir.classes.find((c) => c.name === "PairBox")!;
    assert.ok(pairClass?.construct, "PairBox.construct should exist");
    assert.equal(storage.closedMethodOnly(pairClass.construct), true);

    const emitted = compileIrSource(source, { fileName });
    assert.doesNotMatch(emitted.cpp, /_PairBox\(.*bbl::ir::unbox_native</);
    assert.match(emitted.cpp, /void construct_\d+_PairBox\(.*Ref<native_/);

    // Negative soundness cases: constructor must NOT be closedMethodOnly.
    const negSource = `
interface S { v: number; }
class SpreadCtor {
    v: number;
    constructor(s: S) { this.v = s.v; }
}
class ReadCtorProp {
    v: number;
    constructor(s: S) { this.v = s.v; }
}
class RestCtor {
    v: number;
    constructor(...args: S[]) { this.v = args.length; }
}
class LeakedInst {
    v: number;
    constructor(s: S) { this.v = s.v; }
}
class MapKeyInst {
    v: number;
    constructor(s: S) { this.v = s.v; }
}
class SetLeakedInst {
    v: number;
    constructor(s: S) { this.v = s.v; }
}
const s: S = { v: 1 };
const args = [s];
const a = new SpreadCtor(...args);
const b = new ReadCtorProp(s);
const bCtor = b.constructor;
const c = new RestCtor(s);
const d = new LeakedInst(s);
const m = new Map<MapKeyInst, number>();
m.set(new MapKeyInst(s), 42);
for (const k of m.keys()) {
    const Ctor = k.constructor as new (s: S) => MapKeyInst;
    console.log(new Ctor({ v: 2 }).v);
}
const st = new Set<SetLeakedInst>();
st.add(new SetLeakedInst(s));
console.log(a.v, bCtor, c.v, d, st);
`;
    const neg = createCompilerProgram(
        negSource,
        "open-class-constructor-d5.ts",
    );
    const negIr = lowerProgram(neg.program, neg.checker, neg.sourceFile);
    const negStorage = analyzeStorage(negIr, neg.checker);
    for (const name of [
        "SpreadCtor",
        "ReadCtorProp",
        "RestCtor",
        "LeakedInst",
        "MapKeyInst",
        "SetLeakedInst",
    ]) {
        const cls = negIr.classes.find((each) => each.name === name);
        assert.ok(cls?.construct, `${name}.construct should exist`);
        assert.equal(
            negStorage.closedMethodOnly(cls.construct),
            false,
            `${name}.construct MUST NOT be closedMethodOnly`,
        );
    }
});

test("resolves spread-copied native struct fields, optional unification, cyclic spreads, and native tuples", () => {
    // 1. Target literal declared before source literal in program layout order.
    const spreadSource = `
interface Src { a: number; b: string; }
interface Dst extends Src { extra: number; }
function cloneSrc(src: Src): Dst {
    return { ...src, extra: 1 };
}
const src: Src = { a: 42, b: "ok" };
const dst = cloneSrc(src);
console.log(dst.a, dst.b, dst.extra);
`;
    const spreadProg = createCompilerProgram(
        spreadSource,
        resolve("spread-order-d6.ts"),
    );
    const spreadIr = lowerProgram(
        spreadProg.program,
        spreadProg.checker,
        spreadProg.sourceFile,
    );
    const spreadStorage = analyzeStorage(spreadIr, spreadProg.checker);
    const dstLocal = spreadIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "dst");
    assert.ok(dstLocal, "dst local should exist");
    const dstRep = spreadStorage.representation(dstLocal);
    assert.equal(dstRep.kind, "struct");
    const dstStruct = spreadStorage
        .nativeStructs()
        .find((s) => s.id === dstRep.id);
    assert.ok(dstStruct, "dst native struct should exist");
    const fieldA = dstStruct.fields.find((f) => f.name === "a");
    const fieldB = dstStruct.fields.find((f) => f.name === "b");
    assert.equal(fieldA?.representation.kind, "number");
    assert.equal(fieldB?.representation.kind, "string");

    // 2. Unifies T with optional<undefined, T>, while keeping null | undefined | T dynamic.
    const optSource = `
function makeBox(maybe: number | undefined, nullable: number | null, flag: boolean) {
    const unified = { v: 1 as number | undefined };
    if (flag) unified.v = maybe;
    const mixed = { v: maybe as number | null | undefined };
    if (flag) mixed.v = nullable;
    return [unified.v, mixed.v];
}
console.log(makeBox(2, null, true));
`;
    const optProg = createCompilerProgram(
        optSource,
        resolve("optional-unify-d6.ts"),
    );
    const optIr = lowerProgram(
        optProg.program,
        optProg.checker,
        optProg.sourceFile,
    );
    const optStorage = analyzeStorage(optIr, optProg.checker);
    const unifiedLocal = optIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "unified");
    const mixedLocal = optIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "mixed");
    assert.ok(unifiedLocal && mixedLocal);
    const unifiedRep = optStorage.representation(unifiedLocal);
    const mixedRep = optStorage.representation(mixedLocal);
    assert.equal(unifiedRep.kind, "struct");
    assert.equal(mixedRep.kind, "struct");
    const unifiedField = optStorage
        .nativeStructs()
        .find((s) => s.id === unifiedRep.id)
        ?.fields.find((f) => f.name === "v");
    const mixedField = optStorage
        .nativeStructs()
        .find((s) => s.id === mixedRep.id)
        ?.fields.find((f) => f.name === "v");
    assert.equal(unifiedField?.representation.kind, "optional");
    if (unifiedField?.representation.kind === "optional") {
        assert.equal(unifiedField.representation.absent, "undefined");
        assert.equal(unifiedField.representation.value.kind, "number");
    }
    assert.equal(mixedField?.representation.kind, "dynamic");

    // 3. Cyclic spreads with no concrete primitive store terminate and settle to dynamic.
    const cyclicSource = `
interface NodeA { x?: unknown; tag: number; }
function cycle(flag: boolean): number {
    let a: NodeA = { tag: 1, x: undefined };
    let b: NodeA = { tag: 2, x: undefined };
    if (flag) {
        a = { ...b, tag: 3 };
        b = { ...a, tag: 4 };
    }
    return a.tag + b.tag + (a.x ? 1 : 0);
}
console.log(cycle(true));
`;
    const cyclicProg = createCompilerProgram(
        cyclicSource,
        resolve("cyclic-spread-d6.ts"),
    );
    const cyclicIr = lowerProgram(
        cyclicProg.program,
        cyclicProg.checker,
        cyclicProg.sourceFile,
    );
    const cyclicStorage = analyzeStorage(cyclicIr, cyclicProg.checker);
    const aLocal = cyclicIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "a");
    assert.ok(aLocal);
    const aRep = cyclicStorage.representation(aLocal);
    assert.equal(aRep.kind, "struct");
    const xField = cyclicStorage
        .nativeStructs()
        .find((s) => s.id === aRep.id)
        ?.fields.find((f) => f.name === "x");
    assert.equal(xField?.representation.kind, "dynamic");

    // 4. Native tuple slots stay typed across self-element reads and chained local copies.
    const tupleSource = `
function stepTuple(delta: number): number {
    const pair: [number, number] = [0, 1];
    const prev = pair[0];
    pair[0] = pair[1];
    pair[1] = prev + delta;
    return pair[0] + pair[1];
}
console.log(stepTuple(2));
`;
    const tupleProg = createCompilerProgram(
        tupleSource,
        resolve("tuple-fixpoint-d6.ts"),
    );
    const tupleIr = lowerProgram(
        tupleProg.program,
        tupleProg.checker,
        tupleProg.sourceFile,
    );
    const tupleStorage = analyzeStorage(tupleIr, tupleProg.checker);
    const pairLocal = tupleIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "pair");
    assert.ok(pairLocal);
    const pairRep = tupleStorage.representation(pairLocal);
    assert.equal(pairRep.kind, "struct");
    const pairStruct = tupleStorage
        .nativeStructs()
        .find((s) => s.id === pairRep.id);
    assert.ok(pairStruct);
    assert.equal(pairStruct.fields[0]?.representation.kind, "number");
    assert.equal(pairStruct.fields[1]?.representation.kind, "number");
});

test("deduplicates structurally identical conditional arms before spelling while keeping distinct arms separate", () => {
    // Identical arms with dynamic property reads collapse caches and group switch cases.
    const dedupSource = `
function pick(mode: number, bag: Record<string, unknown>): unknown {
    return mode === 0
        ? bag.alpha
        : mode === 1
          ? bag.beta
          : mode === 2
            ? bag.alpha
            : mode === 3
              ? bag.gamma
              : bag.alpha;
}
function pickAllSame(mode: number, bag: Record<string, unknown>): unknown {
    return mode === 0
        ? bag.alpha
        : mode === 1
          ? bag.alpha
          : mode === 2
            ? bag.alpha
            : mode === 3
              ? bag.alpha
              : bag.alpha;
}
console.log(pick(0, { alpha: 1, beta: 2, gamma: 3 }), pickAllSame(1, { alpha: 4 }));
`;
    const dedup = compileIrSource(dedupSource, {
        fileName: resolve("conditional-dedup-d6.ts"),
    });
    // `pickAllSame` keeps test side effects and emits a single return without a switch.
    assert.match(dedup.cpp, /\[&\]\(\) -> void \{/);
    assert.equal(
        (
            dedup.cpp.match(
                /record_(?:value|find)\(l3_bag, std::string\("alpha"\)\)/g,
            ) ?? []
        ).length,
        1,
    );
    // `pick` collapses the 3 `bag.alpha` arms (branches 0, 2, default) into `default:` alone.
    assert.equal(
        (
            dedup.cpp.match(
                /record_(?:value|find)\(l1_bag, std::string\("alpha"\)\)/g,
            ) ?? []
        ).length,
        1,
    );
    assert.match(dedup.cpp, /case 1:/);
    assert.match(dedup.cpp, /case 2:/);
    assert.doesNotMatch(dedup.cpp, /case 3:/);

    // Negative: arms returning distinct dynamic object literal layouts must NOT merge.
    const distinctSource = `
function makeShape(mode: number): Record<string, number> {
    return mode === 0
        ? { a: 1 }
        : mode === 1
          ? { a: 1 }
          : mode === 2
            ? { a: 1 }
            : mode === 3
              ? { a: 1 }
              : { a: 1 };
}
const obj = makeShape(0);
obj["extra"] = 2;
console.log(obj["a"], obj["extra"]);
`;
    const distinct = compileIrSource(distinctSource, {
        fileName: resolve("conditional-distinct-d6.ts"),
    });
    // Distinct dynamic object literals have distinct shapes and must not collapse to 1 arm.
    assert.match(distinct.cpp, /if \(l1_mode == 0\.0\) return/);
    assert.match(distinct.cpp, /if \(l1_mode == 1\.0\) return/);
    assert.match(distinct.cpp, /if \(l1_mode == 2\.0\) return/);
});

test("reads an element asserted present of a native array or typed array without a value between", () => {
    const source = `
const f32 = new Float32Array([1, 2]);
const nums = [3, 4];
const strs = ["x", "y"];
function sumReads(i: number) {
    try {
        const a = f32[i]!;
        const b = nums[i]!;
        const c = strs[i]!;
        console.log(a, b, c);
    } catch {
        console.log("caught");
    }
}
sumReads(0);
`;
    const emitted = compileIrSource(source, {
        fileName: "native-element-unbox-d6.ts",
    });
    assert.equal(
        emitted.cpp.match(/bbl::ir::native_element_present\(/g)?.length,
        3,
    );
    assert.doesNotMatch(
        emitted.cpp,
        /bbl::ir::unbox<double>\(bbl::ir::native_element\(/,
    );
    assert.doesNotMatch(
        emitted.cpp,
        /bbl::ir::unbox<std::string>\(bbl::ir::native_element\(/,
    );
});

test("omits dead call_resolved_method fallback on sealed closedMethodCall sites while keeping it where a primitive may be the receiver", () => {
    const sealedSource = `
function runSealed(scale: number): number {
    let bias = scale;
    const worker = {
        tag: 1,
        compute(x: number) {
            return x * scale + bias + this.tag;
        },
    };
    bias += 1;
    return worker.compute(5);
}
console.log(runSealed(2));
`;
    const sealed = compileIrSource(sealedSource, {
        fileName: resolve("sealed-closed-method-d6.ts"),
    });
    // One native object: its method's body called directly.
    assert.match(sealed.cpp, /self->f\d+_tag/);
    assert.doesNotMatch(
        sealed.cpp,
        /calls_tagged_closure<|bbl::ir::MethodCache\b|resolve_method\(|call_resolved_method\(/,
    );

    // Multi-target closedMethodCall whose receiver is sealed across all targets
    // also omits the dead call_resolved_method fallback (D7b Pass 3b).
    const sealedPolySource = `
interface Calc { tag: number; compute(x: number): number; }
function runSealedPoly(c: Calc, x: number): number {
    return c.compute(x);
}
let bias = 1;
const w1: Calc = { tag: 1, compute(x: number) { return x + bias + this.tag; } };
const w2: Calc = { tag: 2, compute(x: number) { return x * 2 + bias + this.tag; } };
bias += 1;
console.log(runSealedPoly(w1, 3), runSealedPoly(w2, 4));
`;
    const sealedPoly = compileIrSource(sealedPolySource, {
        fileName: resolve("sealed-poly-closed-method-d7b.ts"),
    });
    assert.match(
        sealedPoly.cpp,
        /Unexpected receiver in closed-set interface method call/,
    );
    assert.doesNotMatch(sealedPoly.cpp, /call_resolved_method\(/);

    // Receivers a tuple spreads are followed too: the field's closure is read
    // natively, not looked up by name.
    const spreadSource = `
interface Calc { tag: number; compute(x: number): number; }
function runSpread(c: Calc, x: number): number {
    return c.compute(x);
}
let bias = 1;
const w1: Calc = { tag: 1, compute(x: number) { return x + bias + this.tag; } };
const w2: Calc = { tag: 2, compute(x: number) { return x * 2 + bias + this.tag; } };
bias += 1;
const args1: [Calc, number] = [w1, 3];
const args2: [Calc, number] = [w2, 4];
console.log(runSpread(...args1), runSpread(...args2));
`;
    const spread = compileIrSource(spreadSource, {
        fileName: resolve("spread-closed-method-d6.ts"),
    });
    assert.match(
        spread.cpp,
        /calls_tagged_closure<\w+>\(object->f\d+_compute, /,
    );
    assert.doesNotMatch(spread.cpp, /call_resolved_method\(/);

    // Object-or-primitive union receiver must NOT be treated as sealed even
    // when only one object layout reaches it, because primitive values need
    // the dynamic call_resolved_method fallback.
    const primUnionSource = `
function runPrimUnion(cond: boolean): string {
    let cap = 1;
    let x: { toString(): string } | number = { toString: () => String(cap) };
    cap += 1;
    if (cond) x = 42;
    return x.toString();
}
console.log(runPrimUnion(true));
`;
    const primUnion = compileIrSource(primUnionSource, {
        fileName: resolve("prim-union-closed-method-d6.ts"),
    });
    assert.doesNotMatch(
        primUnion.cpp,
        /Unexpected receiver in closed-set interface method call/,
    );
});

test("conditional and nullable spreads mark unset fields as optional instead of refusing", () => {
    const source = `
interface Costs {
    opt?: number;
    both: number;
    fixed: number;
}
function makeCosts(opt: number | undefined, flag: boolean): Costs {
    const bothBranch = flag ? { both: 1 } : { both: 2 };
    return {
        ...(opt === undefined ? {} : { opt }),
        ...bothBranch,
        fixed: 10,
    };
}
function makeFromNullable(src: { a: number } | undefined): { a?: number; b: number } {
    return {
        ...src,
        b: 7,
    };
}
const c1 = makeCosts(undefined, true);
const c2 = makeCosts(5, false);
const n1 = makeFromNullable(undefined);
const n2 = makeFromNullable({ a: 3 });
console.log(c1.opt ?? 0, c1.both, c1.fixed, c2.opt ?? 0, c2.both, n1.a ?? -1, n1.b, n2.a ?? -1);
`;
    const compiled = compileIrSource(source, {
        fileName: resolve("conditional-spread-unset-d6.ts"),
    });
    assert.match(compiled.cpp, /std::optional<double> f\d+_opt\b/);
    assert.match(compiled.cpp, /\bdouble f\d+_both\b/);
    assert.match(compiled.cpp, /\bdouble f\d+_fixed\b/);
    assert.match(compiled.cpp, /std::optional<double> f\d+_a\b/);

    // Nullable spread source holding a native array field (`slot.kind === "group"`)
    // must get `undefined` absence via `slotAbsent` -> `natives.lacked`, not refuse.
    const groupSpreadSource = `
interface Src { child: number[]; }
let nullableSrc: Src | null = null;
function makeSrc(): Src {
    const s: Src = { child: [1, 2] };
    nullableSrc = s;
    return s;
}
function makeOuter(src: Src): { child: number[]; x: number } {
    return { ...src, x: 1 };
}
const o = makeOuter(makeSrc());
console.log(o.child.length, o.x, nullableSrc ? 1 : 0);
`;
    const groupSpread = compileIrSource(groupSpreadSource, {
        fileName: resolve("nullable-group-spread-d6.ts"),
    });
    assert.match(groupSpread.cpp, /f\d+_child/);

    // Self-referential dynamic spread cycle must not mark live field `x` as `neverSet`
    // (which would drop `x` during spread copy emission).
    const selfSpreadCycleSource = `
interface S { x?: number | string; y: number; }
function f(prev: S | undefined, k: number): S {
    if (k === 0) return { x: 1, y: 0 };
    if (k === 1) return { x: "a", y: 1 };
    return { ...(prev ?? {}), y: 2 };
}
const r = f(f(undefined, 0), 2);
console.log(r.x, r.y);
`;
    const selfSpreadCycle = compileIrSource(selfSpreadCycleSource, {
        fileName: resolve("self-spread-cycle-d6.ts"),
    });
    assert.match(selfSpreadCycle.cpp, /->f\d+_x\s*=/);
});

test("emits direct double arithmetic for -, *, /, %, ** when one operand cannot be BigInt (D7b Pass 1)", () => {
    const directSource = `
function compute(raw: unknown, flag: boolean): number {
    const a = (raw as any) - 2;
    const b = 3 * (raw as any);
    const c = (raw as any) / (flag as any ? 2 : 4);
    const d = (raw as any) % 5;
    const e = (raw as any) ** 2;
    const f = (raw as any) - flag;
    return a + b + c + d + e + f;
}
console.log(compute(10, true));
`;
    const direct = compileIrSource(directSource, {
        fileName: resolve("direct-double-arith-d7b.ts"),
    });
    assert.match(direct.cpp, /bbl::ir::to_number\(/);
    assert.doesNotMatch(direct.cpp, /bbl::ir::arithmetic\(/);

    // BigInt + dynamic value must keep bbl::ir::arithmetic (both may be BigInt).
    const bigintSource = `
function subBigInt(raw: unknown): unknown {
    return 10n - (raw as any);
}
console.log(subBigInt(3n));
`;
    const bigintCompiled = compileIrSource(bigintSource, {
        fileName: resolve("bigint-value-arith-d7b.ts"),
    });
    assert.match(bigintCompiled.cpp, /bbl::ir::arithmetic\(/);

    // Two dynamic values must keep bbl::ir::arithmetic (both may be BigInt).
    const bothValueSource = `
function mulDyn(a: unknown, b: unknown): unknown {
    return (a as any) * (b as any);
}
console.log(mulDyn(2, 3));
`;
    const bothValue = compileIrSource(bothValueSource, {
        fileName: resolve("both-value-arith-d7b.ts"),
    });
    assert.match(bothValue.cpp, /bbl::ir::arithmetic\(/);

    // '+' with value + number must keep bbl::ir::add (string concatenation).
    const addSource = `
function addDyn(raw: unknown): unknown {
    return (raw as any) + 1;
}
console.log(addDyn("x"));
`;
    const addCompiled = compileIrSource(addSource, {
        fileName: resolve("add-value-number-d7b.ts"),
    });
    assert.match(addCompiled.cpp, /bbl::ir::add\(/);
});

test("keeps T | null locals as std::optional when no store can produce undefined (D7b Pass 2)", () => {
    const cleanSource = `
function findHeading(ok: boolean): number | null {
    if (ok) return 1.5;
    return null;
}
function run(ok: boolean, arr: number[]): number {
    let heading: number | null = null;
    if (ok) heading = 42;
    const fromFn = findHeading(ok);
    const fromCoalesce: number | null = arr[0] ?? null;
    let out = 0;
    if (heading !== null) out += heading;
    if (fromFn !== null) out += fromFn;
    if (fromCoalesce !== null) out += fromCoalesce;
    return out;
}
console.log(run(true, [7]));
`;
    const clean = compileIrSource(cleanSource, {
        fileName: resolve("optional-null-clean-d7b.ts"),
    });
    assert.match(clean.cpp, /std::optional<double>\s+l\d+_heading\b/);
    assert.match(clean.cpp, /std::optional<double>\s+l\d+_fromFn\b/);
    assert.match(clean.cpp, /std::optional<double>\s+l\d+_fromCoalesce\b/);
    assert.match(clean.cpp, /\bdouble\s+l\d+_out\b/);

    // Soundness counterexamples: any undefined store, unchecked read,
    // or implicit-return call must degrade T | null to bbl::ir::Value, and an
    // uninitialized declaration must tell undefined, so that it is not
    // conflated with null.
    const poisonedSource = `
function maybeImplicit(ok: boolean): number | null {
    if (ok) return 1;
    return undefined as unknown as null;
}
function runPoisoned(ok: boolean, arr: number[]): unknown {
    let fromUndef: number | null = null;
    if (ok) fromUndef = undefined as unknown as number | null;
    let fromElem: number | null = null;
    if (ok) fromElem = arr[0];
    let uninit: number | null;
    if (ok) uninit = 5;
    const fromCall: number | null = maybeImplicit(ok);
    return [fromUndef, fromElem, uninit!, fromCall];
}
console.log(runPoisoned(false, []));
`;
    const poisoned = compileIrSource(poisonedSource, {
        fileName: resolve("optional-null-poisoned-d7b.ts"),
    });
    assert.match(poisoned.cpp, /bbl::ir::Value\s+l\d+_fromUndef\b/);
    assert.match(poisoned.cpp, /bbl::ir::Value\s+l\d+_fromElem\b/);
    assert.match(
        poisoned.cpp,
        /std::variant<bbl::ir::Undefined, bbl::ir::Null, double>\s+l\d+_uninit\b/,
    );
    assert.match(poisoned.cpp, /bbl::ir::Value\s+l\d+_fromCall\b/);
});

test("seals this calls inside closedMethodOnly non-subclassed class methods (D7b Pass 3c)", () => {
    const thisSealedSource = `
class Counter {
    value: number;
    constructor(v: number) {
        this.value = v;
    }
    step(n: number): number {
        return this.value + n;
    }
    run(n: number): number {
        return this.step(n) + 1;
    }
}
const c = new Counter(10);
console.log(c.run(5));
`;
    const thisSealed = compileIrSource(thisSealedSource, {
        fileName: resolve("this-sealed-method-d7b.ts"),
    });
    assert.doesNotMatch(thisSealed.cpp, /call_resolved_method\(/);
});

test("degrades T | null locals on string-literal union struct index and Map<string, number | undefined> entry reads", () => {
    const unionIndexSource = `
interface Box { a: number; b?: number }
function readUnion(flag: boolean): unknown {
    const box: Box = flag ? { a: 1, b: 2 } : { a: 1 };
    const key: "a" | "b" = flag ? "a" : "b";
    let fromUnion: number | null = null;
    fromUnion = box[key] as number | null;
    return fromUnion;
}
console.log(readUnion(false));
`;
    const unionIndex = compileIrSource(unionIndexSource, {
        fileName: resolve("optional-null-union-index.ts"),
    });
    assert.match(unionIndex.cpp, /bbl::ir::Value\s+l\d+_fromUnion\b/);

    const mapEntrySource = `
function readMapEntry(): unknown {
    const m = new Map<string, number | undefined>();
    m.set("k", undefined);
    m.set("n", 1);
    let fromMap: number | null = null;
    for (const entry of m) {
        fromMap = entry[1] as number | null;
    }
    return fromMap;
}
console.log(readMapEntry());
`;
    const mapEntry = compileIrSource(mapEntrySource, {
        fileName: resolve("optional-null-map-entry.ts"),
    });
    assert.match(mapEntry.cpp, /bbl::ir::Value\s+l\d+_fromMap\b/);
});

test("does not seal parameter method calls when an untracked target flows through super.run(...)", () => {
    const superCallSource = `
interface Runner {
    step(): number;
}
class TrackedRunner implements Runner {
    step(): number {
        return 1;
    }
}
class Base {
    run(target: Runner): number {
        return target.step();
    }
}
class Sub extends Base {
    override run(target: Runner): number {
        return super.run(target);
    }
}
const b = new Base();
const s = new Sub();
const untrackedTarget = JSON.parse("{}") as Runner;
console.log(b.run(new TrackedRunner()), s.run(untrackedTarget));
`;
    const fileName = resolve("super-method-untracked-arg.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        superCallSource,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const baseRun = ir.classes
        .find((cls) => cls.name === "Base")!
        .methods.get("run")!;
    let stepCall: IrExpression | undefined;
    walkFunction(baseRun, (expr) => {
        if (
            expr.kind === "call" &&
            expr.callee.kind === "method" &&
            expr.callee.name === "step"
        )
            stepCall = expr;
    });
    assert.ok(stepCall, "target.step() call inside Base.run should exist");
    assert.equal(storage.sealedMethod(stepCall), false);
});

test("elides dead tagged-closure thunks and seals property, call, element, and for-of receivers (D8a Pass 1)", () => {
    const sealedSource = `
class Worker {
    base: number;
    constructor(base: number) {
        this.base = base;
    }
    step(n: number): number {
        return this.base + n;
    }
}
function makeWorker(b: number): Worker {
    return new Worker(b);
}
const holder = {
    worker: new Worker(1),
    bump(x: number): number {
        return x + 1;
    },
};
const list: Worker[] = [new Worker(2), new Worker(3)];
const set = new Set<Worker>();
set.add(new Worker(4));
let sum = holder.bump(1) + holder.worker.step(2) + makeWorker(5).step(3) + list[0]!.step(4);
for (const w of list) sum += w.step(1);
for (const w of set) sum += w.step(2);
console.log(sum);
`;
    const compiled = compileIrSource(sealedSource, {
        fileName: resolve("sealed-expanded-d8a.ts"),
    });
    assert.doesNotMatch(compiled.cpp, /call_resolved_method\(/);

    // A literal's method among a class's: each called by its receiver's struct.
    const thunkSource = `
interface Stepper { step(x: number): number; }
class RealStepper implements Stepper {
    step(x: number): number { return x + 1; }
}
const litStepper: Stepper = {
    step(x: number): number { return x + 2; },
};
function runStep(s: Stepper): number { return s.step(10); }
console.log(runStep(new RealStepper()), runStep(litStepper));
`;
    const thunkCompiled = compileIrSource(thunkSource, {
        fileName: resolve("dead-thunk-elision-d8a.ts"),
    });
    assert.match(thunkCompiled.cpp, /std::visit\(/);
    assert.doesNotMatch(
        thunkCompiled.cpp,
        /make_tagged_closure|call_resolved_method|resolve_method/,
    );

    // Soundness counterexamples: leaked parent property and for-of over dynamic
    // array must remain unsealed.
    const unsealedSource = `
class Worker {
    step(): number {
        return 1;
    }
}
const leakedHolder = { worker: new Worker() };
console.log(JSON.stringify(leakedHolder));
function runUnsealed(arr: Worker[]): number {
    let total = leakedHolder.worker.step();
    for (const w of arr) total += w.step();
    return total;
}
console.log(runUnsealed(JSON.parse("[]") as Worker[]));
`;
    const fileName = resolve("unsealed-counterexamples-d8a.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        unsealedSource,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const runUnsealed = ir.functions.find((fn) => fn.name === "runUnsealed")!;
    const stepCalls: IrExpression[] = [];
    walkFunction(runUnsealed, (expr) => {
        if (
            expr.kind === "call" &&
            expr.callee.kind === "method" &&
            expr.callee.name === "step"
        )
            stepCalls.push(expr);
    });
    assert.equal(stepCalls.length, 2);
    for (const call of stepCalls)
        assert.equal(storage.sealedMethod(call), false);
});

test("retains optional<undefined, P> on native struct and tuple fields only for proven P | undefined sources (D8a Pass 2)", () => {
    const promotedSource = `
function build(i: number, key: string): number {
    const nums: number[] = [0.8, 0.4];
    const f32 = new Float32Array([0.25, 0.75]);
    const flags = new Map<string, boolean>();
    flags.set("csm", true);
    const cfg = {
        roughness: nums[i],
        csm: flags.get(key),
    };
    const pair: [number, boolean | undefined] = [f32[i]!, flags.get(key)];
    const r = cfg.roughness ?? 0.5;
    const uncheckedLocal: number = cfg.roughness;
    const p = pair[0] ?? 0.25;
    return cfg.csm ? r + p + (uncheckedLocal ?? 0) : r;
}
console.log(build(0, "csm"));
`;
    const promoted = compileIrSource(promotedSource, {
        fileName: resolve("optional-dynamic-fields-d8a.ts"),
    });
    assert.match(promoted.cpp, /std::optional<double>\s+f\d+_roughness\{\};/);
    assert.match(promoted.cpp, /std::optional<bool>\s+f\d+_csm\{\};/);
    // Unboxed local assigned from proven optional<undefined, double> promotes to
    // std::optional<double> instead of throwing on present_optional (D9 Pass 5).
    assert.match(promoted.cpp, /std::optional<double>\s+l\d+_uncheckedLocal\b/);

    // Soundness counterexamples: JSON-sourced objects (`JSON.parse(...) as Options`),
    // `raw as number` casts, `number | null`, mixed null stores, and primitive
    // variant unions must degrade to bbl::ir::Value (never crash unbox_optional
    // on runtime null or wrong-type values).
    const degradedSource = `
interface Options {
    roughness: number;
    csm?: boolean;
}
interface Raw {
    nullable: number | null;
    mixed: number;
    variant: string | number;
}
function buildDegraded(opts: Options, raw: Raw, dyn: unknown, flag: boolean): unknown {
    const cfg = {
        roughness: opts.roughness,
        csm: opts.csm,
        casted: dyn as number,
    };
    const rec = {
        nullable: raw.nullable,
        mixed: flag ? raw.mixed : null,
        variant: raw.variant,
    };
    return [cfg.roughness, cfg.csm, cfg.casted, rec.nullable, rec.mixed, rec.variant];
}
console.log(
    buildDegraded(
        JSON.parse('{"roughness":null,"csm":null}') as Options,
        JSON.parse('{"nullable":null,"mixed":1,"variant":"a"}') as Raw,
        JSON.parse("null"),
        false,
    ),
);
`;
    const degraded = compileIrSource(degradedSource, {
        fileName: resolve("optional-dynamic-degraded-d8a.ts"),
    });
    assert.match(degraded.cpp, /bbl::ir::Value\s+f\d+_roughness\{\};/);
    assert.match(degraded.cpp, /bbl::ir::Value\s+f\d+_csm\{\};/);
    assert.match(degraded.cpp, /bbl::ir::Value\s+f\d+_casted\{\};/);
    assert.match(degraded.cpp, /bbl::ir::Value\s+f\d+_nullable\{\};/);
    assert.match(degraded.cpp, /bbl::ir::Value\s+f\d+_mixed\{\};/);
    assert.match(degraded.cpp, /bbl::ir::Value\s+f\d+_variant\{\};/);
    assert.doesNotMatch(
        degraded.cpp,
        /bbl::ir::unbox_optional<double>\([^,]+,\s*false\)/,
    );
});

test("rejects sealed dispatch on reused for-of locals, loop-local reassignments, spread-tainted containers, and spread-tainted literals", () => {
    const source = `
class Worker {
    step(): number {
        return 1;
    }
}
function checkAll(
    unsealedArr: Worker[],
    unsealedWorker: Worker,
    unsealedObj: { worker: Worker },
): number {
    const sealedList: Worker[] = [new Worker()];
    let total = 0;

    // 1. Reused for-of local across sealed + unsealed loops
    let reused: Worker;
    for (reused of sealedList) total += reused.step();
    for (reused of unsealedArr) total += reused.step();

    // 2. for-of loop-local reassigned to unsealed parameter
    for (let reassigned of sealedList) {
        reassigned = unsealedWorker;
        total += reassigned.step();
    }

    // 3. [...untrackedArr] spread tainting
    const taintedCopy: Worker[] = [new Worker(), ...unsealedArr];
    for (const w of taintedCopy) total += w.step();

    // 4. { worker, ...untrackedObj } spread property tainting
    const taintedHolder = { worker: new Worker(), ...unsealedObj };
    total += taintedHolder.worker.step();

    return total;
}
console.log(
    checkAll(
        JSON.parse("[]") as Worker[],
        JSON.parse("{}") as Worker,
        JSON.parse("{}") as { worker: Worker },
    ),
);
`;
    const fileName = resolve("sealed-soundness-regressions.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const checkAll = ir.functions.find((fn) => fn.name === "checkAll")!;
    const stepCalls: IrExpression[] = [];
    walkFunction(checkAll, (expr) => {
        if (
            expr.kind === "call" &&
            expr.callee.kind === "method" &&
            expr.callee.name === "step"
        )
            stepCalls.push(expr);
    });
    assert.equal(stepCalls.length, 5);
    for (const call of stepCalls)
        assert.equal(storage.sealedMethod(call), false);
});

test("hoists repeated pure selector property reads lazily inside bbl_select_N while skipping getters, delete, and loose equality (D8a Pass 3)", () => {
    const pureChain =
        Array.from(
            { length: 18 },
            (_, i) => `opts.csm && opts.mode === ${i} ? ${i + 1} : `,
        ).join("") + "0";
    const pureSource = `
interface MatOpts { id?: number; csm?: boolean; mode: number; }
function choose(opts: MatOpts): number {
    return ${pureChain};
}
const a = { csm: true, mode: 5 };
const b = { id: 1, mode: 12, csm: true };
if (Math.random() > 2) Object.defineProperty(a, String(a), { value: 1 });
if (Math.random() > 2) Object.defineProperty(b, String(b), { value: 1 });
console.log(choose(a), choose(b), a, b);
`;
    const pure = compileIrSource(pureSource, {
        fileName: resolve("selector-hoist-pure-d8a.ts"),
    });
    assert.match(pure.cpp, /const auto bbl_select_\d+ =/);
    assert.match(pure.cpp, /std::optional<bbl::ir::Value> bbl_v_0;/);
    assert.match(
        pure.cpp,
        /const auto bbl_get_0 = \[&\]\(\) -> const bbl::ir::Value& \{/,
    );
    assert.equal(pure.cpp.match(/bbl::ir::get\(/g)?.length, 2);
    assert.doesNotMatch(pure.cpp, /bbl::ir::get_in\(/);

    // Soundness counterexample 1: direct getter on tested property.
    const getterChain =
        Array.from(
            { length: 18 },
            (_, i) => `o.key === ${i} ? ${i + 1} : `,
        ).join("") + "0";
    const getterSource = `
let reads = 0;
class Counter {
    current = 5;
    get key(): number {
        reads++;
        return this.current;
    }
}
function chooseGetter(o: Counter): number {
    return ${getterChain};
}
console.log(chooseGetter(new Counter()), reads);
`;
    const withGetter = compileIrSource(getterSource, {
        fileName: resolve("selector-hoist-getter-d8a.ts"),
    });
    assert.match(withGetter.cpp, /const auto bbl_select_\d+ =/);
    assert.doesNotMatch(withGetter.cpp, /std::optional<bbl::ir::Value> bbl_v_/);

    // Soundness counterexample 2: sibling getter mutating a pure property.
    const siblingChain =
        Array.from(
            { length: 18 },
            (_, i) =>
                `o.pureProp === ${i} && o.sideEffect === ${i} ? ${i + 1} : `,
        ).join("") + "0";
    const siblingSource = `
class Sibling {
    pureProp = 0;
    get sideEffect(): number {
        this.pureProp++;
        return this.pureProp;
    }
}
function chooseSibling(o: Sibling): number {
    return ${siblingChain};
}
console.log(chooseSibling(new Sibling()));
`;
    const withSibling = compileIrSource(siblingSource, {
        fileName: resolve("selector-hoist-sibling-getter.ts"),
    });
    assert.doesNotMatch(
        withSibling.cpp,
        /std::optional<bbl::ir::Value> bbl_v_/,
    );

    // Soundness counterexample 3: unary `delete` in selector test.
    const deleteChain =
        Array.from(
            { length: 18 },
            (_, i) => `(delete o.flag) && o.mode === ${i} ? ${i + 1} : `,
        ).join("") + "0";
    const deleteSource = `
interface DelOpts { flag?: boolean; mode: number; }
function chooseDelete(o: DelOpts): number {
    return ${deleteChain};
}
console.log(chooseDelete({ flag: true, mode: 5 }));
`;
    const withDelete = compileIrSource(deleteSource, {
        fileName: resolve("selector-hoist-delete.ts"),
    });
    assert.doesNotMatch(withDelete.cpp, /std::optional<bbl::ir::Value> bbl_v_/);

    // Soundness counterexample 4: loose equality `==` (may invoke valueOf/toString).
    const looseChain =
        Array.from(
            { length: 18 },
            (_, i) => `o.mode == ${i} ? ${i + 1} : `,
        ).join("") + "0";
    const looseSource = `
interface LooseOpts { mode: unknown; }
function chooseLoose(o: LooseOpts): number {
    return ${looseChain};
}
console.log(chooseLoose({ mode: 5 }));
`;
    const withLoose = compileIrSource(looseSource, {
        fileName: resolve("selector-hoist-loose-eq.ts"),
    });
    assert.doesNotMatch(withLoose.cpp, /std::optional<bbl::ir::Value> bbl_v_/);
});

test("relaxes FunctionRef signatures for multi-closure groups with default params, trailing params, and widened returns (D8b)", () => {
    // 1. Extra ignored trailing params + default initializer + omitted call arg.
    const paramsSource = `
function runParams(flag: boolean): number {
    let base = 3;
    const f: (x?: number) => number = flag
        ? () => base
        : (x: number = 10) => x + base;
    return f() + f(4);
}
console.log(runParams(true), runParams(false));
`;
    const paramsProg = createCompilerProgram(
        paramsSource,
        resolve("fnref-default-trailing-d8b.ts"),
    );
    const paramsIr = lowerProgram(
        paramsProg.program,
        paramsProg.checker,
        paramsProg.sourceFile,
    );
    const paramsStorage = analyzeStorage(paramsIr, paramsProg.checker);
    const fLocal = paramsIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "f");
    assert.ok(fLocal);
    const fRep = paramsStorage.representation(fLocal);
    assert.equal(fRep.kind, "function-ref");
    assert.equal(fRep.parameters.length, 1);
    assert.equal(fRep.parameters[0]?.kind, "optional");
    assert.equal(fRep.result.kind, "number");
    const paramsEmitted = compileIrSource(paramsSource, {
        fileName: resolve("fnref-default-trailing-d8b.ts"),
    });
    assert.match(
        paramsEmitted.cpp,
        /bbl::js::FunctionRef<double\(std::optional<double>\), callable_\d+>/,
    );
    assert.match(
        paramsEmitted.cpp,
        /\[\[maybe_unused\]\] std::optional<double> a0/,
    );
    assert.doesNotMatch(paramsEmitted.cpp, /bbl::ir::call\(/);

    // 2. T + optional<undefined, T> return widening.
    const retOptSource = `
function runRetOpt(flag: boolean): number {
    const g: (x: number) => number | undefined = flag
        ? (x: number) => x + 1
        : (x: number) => (x > 0 ? x * 2 : undefined);
    return g(5) ?? 0;
}
console.log(runRetOpt(true), runRetOpt(false));
`;
    const retOptProg = createCompilerProgram(
        retOptSource,
        resolve("fnref-ret-opt-d8b.ts"),
    );
    const retOptIr = lowerProgram(
        retOptProg.program,
        retOptProg.checker,
        retOptProg.sourceFile,
    );
    const retOptStorage = analyzeStorage(retOptIr, retOptProg.checker);
    const gLocal = retOptIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "g");
    assert.ok(gLocal);
    const gRep = retOptStorage.representation(gLocal);
    assert.equal(gRep.kind, "function-ref");
    assert.equal(gRep.result.kind, "optional");
    const retOptEmitted = compileIrSource(retOptSource, {
        fileName: resolve("fnref-ret-opt-d8b.ts"),
    });
    assert.match(
        retOptEmitted.cpp,
        /bbl::js::FunctionRef<std::optional<double>\(double\), callable_\d+>/,
    );
    assert.doesNotMatch(retOptEmitted.cpp, /bbl::ir::call\(/);

    // 3. T + void return widening when every call site discards the result.
    const retVoidSource = `
let acc = 0;
function runRetVoid(flag: boolean): number {
    const h: (x: number) => unknown = flag
        ? (x: number) => { acc += x; return acc; }
        : (x: number) => { acc += x * 2; };
    h(3);
    return acc;
}
console.log(runRetVoid(true), runRetVoid(false));
`;
    const retVoidProg = createCompilerProgram(
        retVoidSource,
        resolve("fnref-ret-void-d8b.ts"),
    );
    const retVoidIr = lowerProgram(
        retVoidProg.program,
        retVoidProg.checker,
        retVoidProg.sourceFile,
    );
    const retVoidStorage = analyzeStorage(retVoidIr, retVoidProg.checker);
    const hLocal = retVoidIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "h");
    assert.ok(hLocal);
    const hRep = retVoidStorage.representation(hLocal);
    assert.equal(hRep.kind, "function-ref");
    assert.equal(hRep.result.kind, "void");
    const retVoidEmitted = compileIrSource(retVoidSource, {
        fileName: resolve("fnref-ret-void-d8b.ts"),
    });
    assert.match(
        retVoidEmitted.cpp,
        /bbl::js::FunctionRef<void\(double\), callable_\d+>/,
    );
    assert.doesNotMatch(retVoidEmitted.cpp, /bbl::ir::call\(/);

    // Soundness counterexample 1: recursive FunctionRef cycle MUST still escape.
    const cycleSource = `
type Rec = (next: Rec) => void;
function runCycle(flag: boolean): void {
    const a: Rec = (next) => { if (flag) next(b); };
    const b: Rec = (next) => { if (!flag) next(a); };
    const chosen: Rec = flag ? a : b;
    chosen(chosen);
}
runCycle(true);
`;
    const cycleProg = createCompilerProgram(
        cycleSource,
        resolve("fnref-cycle-d8b.ts"),
    );
    const cycleIr = lowerProgram(
        cycleProg.program,
        cycleProg.checker,
        cycleProg.sourceFile,
    );
    const cycleStorage = analyzeStorage(cycleIr, cycleProg.checker);
    const chosenLocal = cycleIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "chosen");
    assert.ok(chosenLocal);
    assert.notEqual(
        cycleStorage.representation(chosenLocal).kind,
        "function-ref",
    );

    // T + optional<null, T> widens to optional<null, T>, never to optional<undefined, T>.
    const nullMixSource = `
function runNullMix(flag: boolean): number {
    const k: (x: number) => number | null = flag
        ? (x: number) => x + 1
        : (x: number) => (x > 0 ? x : null);
    return k(2) ?? 0;
}
console.log(runNullMix(true), runNullMix(false));
`;
    const nullMixProg = createCompilerProgram(
        nullMixSource,
        resolve("fnref-null-mix-d8b.ts"),
    );
    const nullMixIr = lowerProgram(
        nullMixProg.program,
        nullMixProg.checker,
        nullMixProg.sourceFile,
    );
    const nullMixStorage = analyzeStorage(nullMixIr, nullMixProg.checker);
    const kLocal = nullMixIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "k");
    assert.ok(kLocal);
    const nullMixRep = nullMixStorage.representation(kLocal);
    assert.equal(nullMixRep.kind, "function-ref");
    assert.deepEqual(nullMixRep.result, {
        kind: "optional",
        absent: "null",
        value: { kind: "number" },
    });
});

test("keeps structs native across Object.assign on tracked ArraySite elements with OOB TypeError guard (D8b)", () => {
    const source = `
function makeState(x: number, y: number) {
    return { x, y, alive: true };
}
function resetSlot(i: number): number {
    const states = [makeState(1, 2), makeState(3, 4)];
    Object.assign(states[i], makeState(10, 20));
    return states[i]!.x + states[i]!.y;
}
console.log(resetSlot(0));
`;
    const prog = createCompilerProgram(
        source,
        resolve("assign-array-elem-d8b.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const statesLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "states");
    assert.ok(statesLocal);
    const statesRep = storage.representation(statesLocal);
    assert.equal(statesRep.kind, "typed-array");
    assert.equal(statesRep.element.kind, "struct");

    const emitted = compileIrSource(source, {
        fileName: resolve("assign-array-elem-d8b.ts"),
    });
    assert.match(
        emitted.cpp,
        /bbl::ir::make_error\("TypeError", "Cannot convert undefined or null to object"\)/,
    );
    assert.match(emitted.cpp, /->f0_x = t\d+->f0_x;/);
    assert.doesNotMatch(emitted.cpp, /bbl::ir::assign\(/);

    // A parsed source is read as the struct the elements stay.
    const unsafeSource = `
function makeState(x: number) {
    return { x };
}
function resetUnsafe(i: number, raw: string): number {
    const states = [makeState(1)];
    const parsed = JSON.parse(raw) as { x: number };
    Object.assign(states[i], parsed);
    return states[i]!.x;
}
console.log(resetUnsafe(0, '{"x":9}'));
`;
    const unsafeProg = createCompilerProgram(
        unsafeSource,
        resolve("assign-array-elem-unsafe-d8b.ts"),
    );
    const unsafeIr = lowerProgram(
        unsafeProg.program,
        unsafeProg.checker,
        unsafeProg.sourceFile,
    );
    const unsafeStorage = analyzeStorage(unsafeIr, unsafeProg.checker);
    const unsafeStates = unsafeIr.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "states");
    assert.ok(unsafeStates);
    assert.equal(
        unsafeStorage.representation(unsafeStates).kind,
        "typed-array",
    );
});

test("keeps returned structs native for awaited closed-method async calls (D8b)", () => {
    const source = `
class AnimalSpawner {
    count = 0;
    async spawn(id: number) {
        this.count += 1;
        return { id, hp: 100 };
    }
}
const literalSpawner = {
    async spawn(id: number) {
        return { id, hp: 50 };
    },
};
async function main() {
    const spawner = new AnimalSpawner();
    const a = await spawner.spawn(1);
    const b = await literalSpawner.spawn(2);
    console.log(a.id + a.hp + b.id + b.hp + spawner.count);
}
void main();
`;
    const prog = createCompilerProgram(
        source,
        resolve("closed-method-native-async-d8b.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const aLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "a");
    const bLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "b");
    assert.ok(aLocal && bLocal);
    assert.equal(storage.representation(aLocal).kind, "struct");
    assert.equal(storage.representation(bLocal).kind, "struct");

    const emitted = compileIrSource(source, {
        fileName: resolve("closed-method-native-async-d8b.ts"),
    });
    assert.match(emitted.cpp, /co_await /);
    assert.match(emitted.cpp, /_async\(/);

    // Soundness counterexample: unawaited closed-method async call must NOT use settled native Promise.
    const unawaitedSource = `
class Spawner {
    async spawn(id: number) {
        return { id, hp: 100 };
    }
}
async function main() {
    const spawner = new Spawner();
    const p = spawner.spawn(1);
    const item = await p;
    console.log(item.id);
}
void main();
`;
    const unawaitedProg = createCompilerProgram(
        unawaitedSource,
        resolve("closed-method-unawaited-d8b.ts"),
    );
    const unawaitedIr = lowerProgram(
        unawaitedProg.program,
        unawaitedProg.checker,
        unawaitedProg.sourceFile,
    );
    const unawaitedStorage = analyzeStorage(unawaitedIr, unawaitedProg.checker);
    const spawnFn = unawaitedIr.classes
        .find((cls) => cls.name === "Spawner")
        ?.methods.get("spawn");
    assert.ok(spawnFn);
    assert.equal(unawaitedStorage.settled(spawnFn), undefined);
});

test("escapes FunctionRef when a T | undefined argument hits a non-optional parameter (D8b regression)", () => {
    const source = `
function runMaybe(flag: boolean, maybe: number | undefined): number {
    const f = flag
        ? (x: number) => x + 1
        : (x?: number) => (x ?? 0) + 2;
    return f(maybe as number);
}
console.log(runMaybe(true, undefined), runMaybe(false, 5));
`;
    const prog = createCompilerProgram(
        source,
        resolve("fnref-maybe-undefined-arg.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "f");
    assert.ok(fLocal);
    assert.notEqual(storage.representation(fLocal).kind, "function-ref");
});

test("passes an omitted struct parameter of a FunctionRef as an absent struct (D8b regression)", () => {
    const source = `
interface Box { v: number; }
function runStructOpt(flag: boolean): number {
    const def: Box = { v: 10 };
    const f: (s?: Box) => number = flag
        ? (s?: Box) => (s ? s.v : 0)
        : (s: Box = def) => s.v;
    return f() + f(undefined) + f({ v: 7 });
}
console.log(runStructOpt(true), runStructOpt(false));
`;
    const prog = createCompilerProgram(
        source,
        resolve("fnref-optional-struct-default.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fLocal = ir.functions
        .flatMap((fn) => fn.locals)
        .find((local) => local.name === "f");
    assert.ok(fLocal);
    assert.equal(storage.representation(fLocal).kind, "function-ref");

    const emitted = compileIrSource(source, {
        fileName: resolve("fnref-optional-struct-default.ts"),
    });
    assert.match(emitted.cpp, /FunctionRef<double\(bbl::js::Ref<native_\d+>\)/);
    assert.doesNotMatch(emitted.cpp, /bbl::ir::present_optional\(a0,/);
});

test("excludes super-method targets and this-reading field closures from closedNativeAsync (D8b regression)", () => {
    const superSource = `
class BaseSpawner {
    async spawn(id: number) {
        return { id, hp: 100 };
    }
}
class DerivedSpawner extends BaseSpawner {
    override async spawn(id: number) {
        const base = await super.spawn(id);
        return { id: base.id, hp: base.hp + 10 };
    }
}
async function main() {
    const b = new BaseSpawner();
    const d = new DerivedSpawner();
    const r1 = await b.spawn(1);
    const r2 = await d.spawn(2);
    console.log(r1.hp + r2.hp);
}
void main();
`;
    const superProg = createCompilerProgram(
        superSource,
        resolve("closed-native-async-super.ts"),
    );
    const superIr = lowerProgram(
        superProg.program,
        superProg.checker,
        superProg.sourceFile,
    );
    const superStorage = analyzeStorage(superIr, superProg.checker);
    const baseClass = superIr.classes.find((c) => c.name === "BaseSpawner");
    assert.ok(baseClass);
    const baseSpawn = baseClass.methods.get("spawn");
    assert.ok(baseSpawn);
    assert.equal(superStorage.settled(baseSpawn), undefined);

    const thisFieldSource = `
const holder = {
    x: 42,
    async get() {
        return { v: this.x };
    },
};
async function main() {
    const r = await holder.get();
    console.log(r.v);
}
void main();
`;
    const thisProg = createCompilerProgram(
        thisFieldSource,
        resolve("closed-native-async-this-field.ts"),
    );
    const thisIr = lowerProgram(
        thisProg.program,
        thisProg.checker,
        thisProg.sourceFile,
    );
    const thisStorage = analyzeStorage(thisIr, thisProg.checker);
    const getFn = thisIr.functions.find((fn) => fn.name === "get");
    assert.ok(getFn);
    assert.equal(thisStorage.settled(getFn), undefined);
});

test("keeps TypedArray keys native in WeakMap and WeakSet without Value boxing (D9 Pass 1)", () => {
    const source = `
const buf = new Float32Array(4);
const wm = new WeakMap<Float32Array, number>();
const ws = new WeakSet<Float32Array>();
wm.set(buf, 42);
ws.add(buf);
console.log(wm.get(buf), ws.has(buf));
`;
    const prog = createCompilerProgram(
        source,
        resolve("typed-array-weakmap-d9.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const bufLocal = ir.entry.locals.find((local) => local.name === "buf");
    assert.ok(bufLocal);
    assert.equal(storage.representation(bufLocal).kind, "typed-numbers");

    const emitted = compileIrSource(source, {
        fileName: resolve("typed-array-weakmap-d9.ts"),
    });
    assert.match(
        emitted.cpp,
        /bbl::ir::weak_key_identity\((?:g\d+_buf\.ref\("buf"\)|l\d+_buf)\)/,
    );
});

test("preserves DictionarySite through Object.freeze when unmutated and escapes when mutated or deleted (D9 Pass 2)", () => {
    const pureSource = `
const dict: Record<string, number> = {};
const frozen = Object.freeze(dict);
console.log(frozen["a"]);
`;
    const pureProg = createCompilerProgram(
        pureSource,
        resolve("frozen-dict-pure-d9.ts"),
    );
    const pureIr = lowerProgram(
        pureProg.program,
        pureProg.checker,
        pureProg.sourceFile,
    );
    const pureStorage = analyzeStorage(pureIr, pureProg.checker);
    const dictLocal = pureIr.entry.locals.find(
        (local) => local.name === "dict",
    );
    assert.ok(dictLocal);
    assert.equal(
        pureStorage.representation(dictLocal).kind,
        "typed-dictionary",
    );

    const deletedSource = `
const dict: Record<string, number> = {};
const frozen = Object.freeze(dict);
delete frozen["a"];
`;
    const deletedProg = createCompilerProgram(
        deletedSource,
        resolve("frozen-dict-delete-d9.ts"),
    );
    const deletedIr = lowerProgram(
        deletedProg.program,
        deletedProg.checker,
        deletedProg.sourceFile,
    );
    const deletedStorage = analyzeStorage(deletedIr, deletedProg.checker);
    const deletedLocal = deletedIr.entry.locals.find(
        (local) => local.name === "dict",
    );
    assert.ok(deletedLocal);
    assert.equal(deletedStorage.representation(deletedLocal).kind, "object");
});

test("elides neverSet dynamic fields on literal-only native structs but preserves class declared fields (D9 Pass 3)", () => {
    const source = `
interface Opts {
    a: number;
    unused?: unknown;
}
const o: Opts = { a: 1 };
console.log(o.a, o.unused);

class Holder {
    a = 1;
    unused?: unknown;
}
const h = new Holder();
console.log(h.a, h.unused, "unused" in h);
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("elide-neverset-d9.ts"),
    });
    // Literal struct omits the neverSet dynamic slot while class struct retains it.
    const structDefs = [
        ...emitted.cpp.matchAll(/^struct native_\d+ \{[\s\S]*?^\};/gm),
    ].map((m) => m[0]);
    assert.ok(structDefs.length >= 2);
    const literalStruct = structDefs.find((s) => !s.includes("unused"));
    const classStruct = structDefs.find((s) => s.includes("unused"));
    assert.ok(literalStruct, "expected literal struct to elide neverSet field");
    assert.ok(classStruct, "expected class struct to retain declared field");
});

test("hoists repeated pure PropertyCache reads in if/else-if chains and straight-line CSE while rejecting getters (D9 Pass 4)", () => {
    const pureSource = `
function dispatch(obj: Record<string, unknown>): number {
    if (obj.kind === "a") {
        return 1;
    } else if (obj.kind === "b") {
        return 2;
    } else if (obj.kind === "c") {
        return 3;
    }
    const x = obj.val;
    const y = obj.val;
    return x === y ? 4 : 5;
}
console.log(dispatch({ kind: "b", val: 10 }));
`;
    const pureEmitted = compileIrSource(pureSource, {
        fileName: resolve("if-hoist-cse-d9.ts"),
    });
    const cacheMatches = pureEmitted.cpp.match(/bbl::ir::get\(/g) ?? [];
    // One cached read for obj.kind across 3 branches + one cached read for obj.val across 2 statements.
    assert.equal(cacheMatches.length, 2);
    assert.match(pureEmitted.cpp, /std::optional<bbl::ir::Value> bbl_v_/);

    const getterSource = `
class WithGetter {
    count = 0;
    get kind(): string {
        this.count += 1;
        return this.count > 1 ? "b" : "a";
    }
}
function check(obj: Record<string, unknown>): number {
    if (obj.kind === "x") return 1;
    else if (obj.kind === "b") return 2;
    return 0;
}
const g = new WithGetter();
console.log(check(g as unknown as Record<string, unknown>));
`;
    const getterEmitted = compileIrSource(getterSource, {
        fileName: resolve("if-hoist-getter-d9.ts"),
    });
    assert.doesNotMatch(
        getterEmitted.cpp,
        /std::optional<bbl::ir::Value> bbl_v_/,
    );
});

test("promotes proven optional<undefined, P> locals and emits unboxed NaN numeric ops while demoting null stores (D9 Pass 5)", () => {
    const source = `
function compute(idx: number, raw: unknown): number {
    const arr = [10, 20, 30];
    const x: number = arr[idx];
    const y: number = x;
    const missing = x === undefined;
    const sum = y + 1;
    const ok = y >= 5;

    let z: number = arr[idx];
    z = raw as number;
    return (missing ? 0 : ok ? sum : 0) + z;
}
console.log(compute(1, 3));
`;
    const prog = createCompilerProgram(
        source,
        resolve("optional-local-prop-d9.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "compute")!;
    const xLocal = fn.locals.find((l) => l.name === "x")!;
    const yLocal = fn.locals.find((l) => l.name === "y")!;
    const zLocal = fn.locals.find((l) => l.name === "z")!;

    assert.deepEqual(storage.representation(xLocal), {
        kind: "optional",
        absent: "undefined",
        value: { kind: "number" },
    });
    assert.deepEqual(storage.representation(yLocal), {
        kind: "optional",
        absent: "undefined",
        value: { kind: "number" },
    });
    assert.equal(storage.representation(zLocal).kind, "dynamic");

    const emitted = compileIrSource(source, {
        fileName: resolve("optional-local-prop-d9.ts"),
    });
    assert.match(
        emitted.cpp,
        /\.value_or\(std::numeric_limits<double>::quiet_NaN\(\)\)/,
    );
    assert.doesNotMatch(emitted.cpp, /bbl::ir::greater_equal\(/);
});

test("does not hoist straight-line PropertyCache reads across dynamic coercion (D9 Pass 4)", () => {
    const source = `
function readAcrossCoercion(obj: Record<string, unknown>, x: unknown): unknown {
    const a = obj.val;
    const coerced = (x as number) + 1;
    const b = obj.val;
    return [a, b, coerced];
}
const box: Record<string, unknown> = JSON.parse('{"val":1}');
const mutator = {
    valueOf(): number {
        box.val = 2;
        return 10;
    },
};
console.log(readAcrossCoercion(box, mutator));
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("cse-no-hoist-coercion-d9.ts"),
    });
    assert.doesNotMatch(emitted.cpp, /std::optional<bbl::ir::Value> bbl_v_/);
    const getMatches = emitted.cpp.match(/bbl::ir::get(?:_in)?\(/g) ?? [];
    assert.equal(getMatches.length, 2);
});

test("demotes optional<undefined, string> local to dynamic across += with potentially undefined rhs (D9 Pass 5)", () => {
    const source = `
function concat(): string {
    const arr = ["a", "b"];
    let s: string = arr[5];
    s += arr[6];
    let ok: string = arr[5];
    ok += "!";
    return s + ok;
}
console.log(concat());
`;
    const prog = createCompilerProgram(
        source,
        resolve("optional-string-compound-d9.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "concat")!;
    const sLocal = fn.locals.find((l) => l.name === "s")!;
    const okLocal = fn.locals.find((l) => l.name === "ok")!;

    assert.equal(storage.representation(sLocal).kind, "dynamic");
    assert.deepEqual(storage.representation(okLocal), {
        kind: "optional",
        absent: "undefined",
        value: { kind: "string" },
    });
});

test("retains interface-optional fields written only through conditional spread into a native literal struct (D9 Pass 3 regression)", () => {
    const source = `
interface RoofOpts {
    base: number;
    openFrac?: number;
    discardBuried?: boolean;
    neverWritten?: unknown;
}
function makeOpts(flag: boolean, frac: number): number {
    const opts: RoofOpts = {
        base: 1,
        ...(flag ? { openFrac: frac } : { discardBuried: true }),
    };
    return opts.base + (opts.openFrac ?? 0) + (opts.discardBuried ? 1 : 0);
}
console.log(makeOpts(true, 0.5), makeOpts(false, 0.5));
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("spread-optional-field-neverset-d9.ts"),
    });
    assert.match(emitted.cpp, /f\d+_openFrac/);
    assert.match(emitted.cpp, /f\d+_discardBuried/);
    assert.doesNotMatch(emitted.cpp, /f\d+_neverWritten/);
    // Ensure every member assignment targets a declared struct field (no elided write).
    const structDefs = [
        ...emitted.cpp.matchAll(/^struct native_\d+ \{[\s\S]*?^\};/gm),
    ].map((m) => m[0]);
    assert.ok(
        structDefs.some(
            (s) => s.includes("openFrac") && s.includes("discardBuried"),
        ),
        "expected target struct to declare both spread-populated optional fields",
    );
});

test("reads native-value dictionaries via record_find as optional<undefined, V>", () => {
    const source = `
type TradeTable = Record<string, readonly string[]>;
const SCOPE = Object.freeze({
    constants: Object.freeze<TradeTable>({
        alpha: ["steward"],
    }),
});
function omitted(trades: readonly string[] | undefined): boolean {
    return trades !== undefined && trades.length > 0;
}
function checkTrade(name: string): boolean {
    return omitted(SCOPE.constants[name]);
}
const GOODS: Record<string, { label: string }> = {
    bread: { label: "Loaf" },
};
function lookupGood(key: string): string {
    const item = GOODS[key];
    return item ? item.label : "none";
}
function hasFrame(key: string, node: string): boolean {
    return SCOPE.constants[key]?.includes(node) ?? false;
}
console.log(
    checkTrade("alpha"),
    checkTrade("missing"),
    lookupGood("bread"),
    lookupGood("missing"),
    hasFrame("alpha", "steward"),
    hasFrame("missing", "steward"),
);
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("dictionary-native-record-find.ts"),
    });
    assert.match(emitted.cpp, /bbl::ir::record_find\(/);

    // Unchecked struct-array field and tuple reads keep unboxed local/return types.
    const structReadSource = `
interface Entry { s: string; n: number; }
function readEntry(arr: Entry[], i: number): number {
    const item = arr[i];
    const s = item.s;
    const n = item.n;
    return s.length + n;
}
function readPair(pairs: [number, string][], i: number): number {
    const p = pairs[i];
    const x = p[0];
    return x;
}
console.log(readEntry([{ s: "hi", n: 3 }], 0), readPair([[7, "ok"]], 0));
`;
    const structEmitted = compileIrSource(structReadSource, {
        fileName: resolve("unchecked-struct-field-unboxed.ts"),
    });
    assert.match(structEmitted.cpp, /double f\d+_readEntry\(/);
    assert.match(structEmitted.cpp, /double f\d+_readPair\(/);
    assert.match(structEmitted.cpp, /std::string l\d+(?:_\d+)?_s =/);
    assert.match(structEmitted.cpp, /double l\d+(?:_\d+)?_n =/);
});

test("keeps new TypedArray(numExpr) native via static numeric type (D10 Pass 1)", () => {
    const source = `
function makeBuffers(idx: number, raw: unknown): number {
    const sizes = [4, 8];
    const n: number = sizes[idx];
    const dynN: number = raw as number;
    const a = new Float32Array(n);
    const b = new Uint16Array(dynN);
    a[0] = 3.5;
    b[0] = 7;
    return a.length + b.length;
}
console.log(makeBuffers(0, 2));
`;
    const prog = createCompilerProgram(
        source,
        resolve("typed-array-numeric-len-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "makeBuffers")!;
    const aLocal = fn.locals.find((l) => l.name === "a")!;
    const bLocal = fn.locals.find((l) => l.name === "b")!;

    assert.equal(storage.representation(aLocal).kind, "typed-numbers");
    assert.equal(storage.representation(bLocal).kind, "typed-numbers");

    const emitted = compileIrSource(source, {
        fileName: resolve("typed-array-numeric-len-d10.ts"),
    });
    assert.match(emitted.cpp, /bbl::ir::native_typed_of_length<float>/);
    assert.match(emitted.cpp, /bbl::ir::native_typed_of_length<std::uint16_t>/);
    assert.doesNotMatch(emitted.cpp, /bbl::ir::native_typed_view</);
});

test("unpacks native Promise<T>.prototype.then/catch/finally and guards unboxable pass-through (D10 Pass 2)", () => {
    const source = `
interface Payload {
    x: number;
    y: number;
}
async function loadPayload(): Promise<Payload> {
    return { x: 3, y: 4 };
}
async function loadCount(): Promise<number> {
    return 42;
}
async function loadEscaped(): Promise<Payload> {
    return { x: 1, y: 2 };
}
const p1 = loadPayload();
p1.then(
    (v) => {
        console.log(v.x + v.y);
    },
    (err) => {
        console.log(err);
    },
);
loadPayload().catch((err) => {
    console.log(err);
});
const p2 = loadCount().catch(() => 0);
const p3 = loadEscaped().catch(() => ({ x: 0, y: 0 }));
console.log(p2, p3);
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("native-promise-then-d10.ts"),
    });
    assert.match(emitted.cpp, /bbl::ir::native_typed_promise_then\(/);
    assert.match(emitted.cpp, /bbl::ir::native_typed_promise_catch\(/);
    const prog = createCompilerProgram(
        source,
        resolve("native-promise-then-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const loadPayload = ir.functions.find((f) => f.name === "loadPayload")!;
    const loadCount = ir.functions.find((f) => f.name === "loadCount")!;
    const loadEscaped = ir.functions.find((f) => f.name === "loadEscaped")!;
    assert.ok(storage.settled(loadPayload) !== undefined);
    assert.ok(storage.settled(loadCount) !== undefined);
    // `loadEscaped().catch(...)` is read as a dynamic Promise value, so its
    // unboxable struct promise escapes cleanly.
    assert.equal(storage.settled(loadEscaped), undefined);
});

test("propagates compositional optional<undefined, P>, neverSet reads, and optional returns (D10 Pass 3)", () => {
    const source = `
interface Sparse {
    present: number;
    neverWritten?: number;
}
function getAt(arr: number[], i: number): number {
    return arr[i];
}
function compute(
    arr: number[],
    f32: Float32Array,
    flag: boolean,
    i: number,
): number {
    const s: Sparse = { present: 1 };
    const fromFn: number = getAt(arr, i);
    const fromCond: number = flag ? arr[i] : 0;
    const fromNullish: number = arr[i] ?? arr[i + 1];
    const fromTyped: number = f32[i];
    const fromNeverSet: number = flag ? 2 : (s.neverWritten as number);
    const badLogical: number = (flag && arr[i]) as number;
    return (
        (fromFn ?? 0) +
        (fromCond ?? 0) +
        (fromNullish ?? 0) +
        (fromTyped ?? 0) +
        (fromNeverSet ?? 0) +
        (badLogical ?? 0)
    );
}
const dynamicF32 = new Float32Array(2);
console.log(dynamicF32, compute([1, 2], dynamicF32, true, 0));
`;
    const prog = createCompilerProgram(
        source,
        resolve("compositional-optional-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const getAtFn = ir.functions.find((f) => f.name === "getAt")!;
    const getAtRep = storage.representation(getAtFn);
    assert.equal(getAtRep.kind, "function");
    assert.deepEqual(getAtRep.result, {
        kind: "optional",
        absent: "undefined",
        value: { kind: "number" },
    });

    const fn = ir.functions.find((f) => f.name === "compute")!;
    const optNum = {
        kind: "optional",
        absent: "undefined",
        value: { kind: "number" },
    };
    assert.deepEqual(
        storage.representation(fn.locals.find((l) => l.name === "fromFn")!),
        optNum,
    );
    assert.deepEqual(
        storage.representation(fn.locals.find((l) => l.name === "fromCond")!),
        optNum,
    );
    assert.deepEqual(
        storage.representation(
            fn.locals.find((l) => l.name === "fromNullish")!,
        ),
        optNum,
    );
    assert.deepEqual(
        storage.representation(fn.locals.find((l) => l.name === "fromTyped")!),
        optNum,
    );
    assert.deepEqual(
        storage.representation(
            fn.locals.find((l) => l.name === "fromNeverSet")!,
        ),
        optNum,
    );
    // `flag && arr[i]` can evaluate to `false` (boolean), so it must stay dynamic.
    assert.equal(
        storage.representation(fn.locals.find((l) => l.name === "badLogical")!)
            .kind,
        "dynamic",
    );
});

test("spreads boxable native structs and dictionaries into dynamic literals without define_spread (D10 Pass 4)", () => {
    const source = `
function spreadBoxable(k: string, flag: boolean): unknown {
    const s = { a: 1, b: "hi" };
    const dict: Record<string, number> = {};
    dict["x"] = 10;
    const out1 = { ...s, [k]: 99 };
    const out2 = { ...dict, [k]: 42 };
    // A nested native Set is boxed where the dynamic literal takes it.
    const nested = { seen: new Set<number>([1, 2, 3]) };
    const out3 = { ...nested, [k]: 7 };
    // Mixing explicit undefined and lacked on same field must escape for JS own-key parity.
    const mixed = flag ? { a: undefined as number | undefined, b: 1 } : { b: 2 };
    const out4 = { ...mixed, [k]: 3 };
    return [out1, out2, out3, out4];
}
console.log(spreadBoxable("z", true));
`;
    const prog = createCompilerProgram(
        source,
        resolve("native-spread-dynamic-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "spreadBoxable")!;

    assert.equal(
        storage.representation(fn.locals.find((l) => l.name === "s")!).kind,
        "struct",
    );
    assert.equal(
        storage.representation(fn.locals.find((l) => l.name === "dict")!).kind,
        "typed-dictionary",
    );
    assert.equal(
        storage.representation(fn.locals.find((l) => l.name === "nested")!)
            .kind,
        "struct",
    );
    // `mixed` mixes an explicit `undefined` with a lacked field: each of its
    // objects keeps its own keys.
    assert.equal(
        storage.representation(fn.locals.find((l) => l.name === "mixed")!).kind,
        "struct",
    );

    const emitted = compileIrSource(source, {
        fileName: resolve("native-spread-dynamic-d10.ts"),
    });
    assert.match(emitted.cpp, /bbl::ir::record_keys\(/);
    assert.match(emitted.cpp, /bbl::js::Set<double> f0_seen;/);
    assert.match(emitted.cpp, /"seen", bbl::ir::box_native\(/);
});

test("does not union unrelated closures through non-callable unknown places while keeping FunctionRef (D10 Pass 5)", () => {
    const source = `
function sink(v: unknown): void {
    console.log(v);
}
function run(flag: boolean): number {
    const f1 = (x: number): number => x + 1;
    const f2 = (x: number): number => x * 2;
    const cb: (x: number) => number = flag ? f1 : f2;

    const u1 = (): number => 10;
    const u2 = (a: string): number => a.length;
    const box: unknown = flag ? u1 : u2;
    sink(box);
    return cb(5);
}
console.log(run(true));
`;
    const prog = createCompilerProgram(
        source,
        resolve("closure-grouping-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "run")!;
    const cbLocal = fn.locals.find((l) => l.name === "cb")!;
    const boxLocal = fn.locals.find((l) => l.name === "box")!;

    assert.equal(storage.representation(cbLocal).kind, "function-ref");
    assert.equal(storage.representation(boxLocal).kind, "dynamic");
});

test("escapes nullable or optional Promise.then callbacks and unboxable Promise receivers (D10 Pass 2)", () => {
    const source = `
interface Payload {
    x: number;
}
async function loadPayload(): Promise<Payload> {
    return { x: 7 };
}
async function loadCount(): Promise<number> {
    return 42;
}
function run(flag: boolean): void {
    const onFulfilled: ((v: Payload) => void) | undefined = flag
        ? (v) => {
              console.log(v.x);
          }
        : undefined;
    loadPayload().then(onFulfilled);

    const onCount: ((n: number) => void) | null = flag
        ? (n) => {
              console.log(n);
          }
        : null;
    loadCount().then(onCount);
}
run(true);
`;
    const prog = createCompilerProgram(
        source,
        resolve("nullable-promise-then-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const loadPayload = ir.functions.find((f) => f.name === "loadPayload")!;
    const runFn = ir.functions.find((f) => f.name === "run")!;
    const onFulfilled = runFn.locals.find((l) => l.name === "onFulfilled")!;
    const onCount = runFn.locals.find((l) => l.name === "onCount")!;

    assert.equal(storage.settled(loadPayload), undefined);
    assert.notEqual(storage.representation(onFulfilled).kind, "closure");
    assert.notEqual(storage.representation(onFulfilled).kind, "function-ref");
    assert.notEqual(storage.representation(onCount).kind, "closure");
    assert.notEqual(storage.representation(onCount).kind, "function-ref");

    const emitted = compileIrSource(source, {
        fileName: resolve("nullable-promise-then-d10.ts"),
    });
    assert.ok(emitted.cpp.length > 0);
});

test("escapes nested logical/conditional left operand of ?? in dynamic object spread (D10 Pass 4)", () => {
    const source = `
function spreadNestedNullish(flag: boolean, k: string): unknown {
    const s = { a: 1 };
    const fallback = { b: 2 };
    const out = { ...((flag && s) ?? fallback), [k]: 9 };
    return out;
}
console.log(spreadNestedNullish(true, "z"));
`;
    const prog = createCompilerProgram(
        source,
        resolve("nested-nullish-dynamic-spread-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "spreadNestedNullish")!;
    const sLocal = fn.locals.find((l) => l.name === "s")!;
    const fallbackLocal = fn.locals.find((l) => l.name === "fallback")!;

    // `s` is inside the `&&` left operand of `??`, so the nested nullish
    // spread falls back to dynamic `define_spread` and escapes cleanly.
    assert.equal(storage.representation(sLocal).kind, "object");
    // The checker drops `fallback` from the type of what is spread
    // (`false | { a }`): no type tells how its object is held there.
    assert.equal(storage.representation(fallbackLocal).kind, "object");

    const emitted = compileIrSource(source, {
        fileName: resolve("nested-nullish-dynamic-spread-d10.ts"),
    });
    assert.match(emitted.cpp, /bbl::ir::define_spread\(/);
});

test("spreads a struct with post-construction assignment to a lacked field into a dynamic literal (D10 Pass 4)", () => {
    const source = `
function spreadAssignedLacked(flag: boolean, k: string): unknown {
    const s: { a?: number; b: number } = flag ? { a: 1, b: 2 } : { b: 2 };
    s.a = 3;
    const out = { ...s, [k]: 9 };
    return out;
}
console.log(spreadAssignedLacked(false, "z"));
`;
    const prog = createCompilerProgram(
        source,
        resolve("assigned-lacked-dynamic-spread-d10.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "spreadAssignedLacked")!;
    const sLocal = fn.locals.find((l) => l.name === "s")!;

    assert.equal(storage.representation(sLocal).kind, "struct");

    const emitted = compileIrSource(source, {
        fileName: resolve("assigned-lacked-dynamic-spread-d10.ts"),
    });
    // Its own keys tell the dynamic literal which fields to copy.
    assert.match(
        emitted.cpp,
        /bbl::ir::define_spread\(t\d+, bbl::ir::box_native\(/,
    );
});

test("short-circuits ??/||/&& over neverSet struct fields without refusing native struct fallback (D10 Pass 4 regression)", () => {
    const source = `
interface Cfg { a: number; b: number; }
interface Opts { bodyHeight: number; config?: Partial<Cfg>; }
class ClassOpts { bodyHeight = 2; config?: Partial<Cfg>; }
function defaults(h: number): Cfg { return { a: h, b: 1 }; }
function createFromLit(opts: Opts): Cfg {
    return { ...defaults(opts.bodyHeight), ...(opts.config ?? {}) };
}
function createFromClass(opts: ClassOpts): Cfg {
    return { ...defaults(opts.bodyHeight), ...(opts.config ?? {}) };
}
console.log(createFromLit({ bodyHeight: 3 }).a, createFromClass(new ClassOpts()).a);
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("neverset-nullish-spread-fallback.ts"),
    });
    assert.ok(emitted.cpp.length > 0);

    // Side effects and null-receiver TypeError on neverSet reads must be preserved when converted to optional.
    const sideEffectSource = `
interface Opts { num?: number; }
let calls = 0;
function maybeNull(flag: boolean): Opts | null {
    calls++;
    return flag ? {} : null;
}
function fNullAnd(flag: boolean): number | undefined {
    return (maybeNull(flag) as Opts).num && 1;
}
function fNullRead(flag: boolean): number | undefined {
    return (maybeNull(flag) as Opts).num;
}
console.log(fNullAnd(true), fNullRead(true), calls);
`;
    const sideEffectEmitted = compileIrSource(sideEffectSource, {
        fileName: resolve("neverset-side-effect-convert.ts"),
    });
    assert.match(
        sideEffectEmitted.cpp,
        /f\d+_maybeNull\(.*\)[\s\S]*std::optional<double>\(\)/,
    );
    assert.match(sideEffectEmitted.cpp, /Cannot read properties of null/);
});

test("handles non-null tuple array reads and unchecked struct(absent:none) | null locals without optional-tag mismatch", () => {
    const source = `
const TINTS: readonly (readonly [number, number])[] = [
    [1.0, 2.0],
    [3.0, 4.0],
];
function planAsserted(flag: boolean, idx: number): number {
    const tint = flag ? TINTS[idx]! : null;
    return tint ? tint[0] + tint[1] : -1;
}
function planUnchecked(flag: boolean, idx: number): string {
    const tint: readonly [number, number] | null = flag ? TINTS[idx] : null;
    return tint === null ? "null" : tint === undefined ? "undef" : String(tint[0]);
}
console.log(planAsserted(true, 0), planAsserted(false, 0), planUnchecked(true, 5), planUnchecked(false, 0));
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("tuple-array-nonnull-and-both.ts"),
    });
    assert.ok(emitted.cpp.length > 0);
});

test("optional method call on optional-wrapped native struct passes undefined receiver instead of boxing", () => {
    const source = `
interface Fan {
    id: number;
    close?: () => void;
    open?: (numbered: boolean) => void;
}
function setup(f1: Fan, f2: Fan): () => void {
    const fans = [f1, f2].filter((f) => Boolean(f.close && f.open));
    let active: Fan | null = null;
    return () => {
        const fan = fans.find((c) => c.id === 1);
        if (fan) {
            for (const f of fans) f.close?.();
            active = null;
            fan.open?.(true);
            active = fan;
            return;
        }
        if (active) {
            active.close?.();
            active = null;
        }
    };
}
const cb = setup(
    { id: 1, close: () => console.log("c1"), open: (n) => console.log("o1", n) },
    { id: 2, close: () => console.log("c2"), open: (n) => console.log("o2", n) },
);
cb();
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("optional-struct-method-call.ts"),
    });
    assert.ok(emitted.cpp.length > 0);
});

test("treats null Ref holes as absent for non-null struct arrays while preserving null in nullable struct arrays", () => {
    const source = `
interface Host {
    key: number;
    visible: boolean;
}
interface NullableItem {
    id: number;
}
const hosts: Host[] = [];
function sync(n: number): number {
    hosts.length = n;
    for (let i = 0; i < n; i++) {
        const host = hosts[i] ?? (hosts[i] = { key: 0, visible: false });
        host.key = i + 1;
        host.visible = i % 2 === 0;
    }
    return hosts[0]?.key ?? -1;
}
const nullable: NullableItem[] = [{ id: 7 }];
let holder: NullableItem | null = null;
function readNullable(i: number): string {
    const item = nullable[i];
    if (i === 99) holder = item ?? null;
    if (item === undefined) return "undef";
    return String(item.id) + String(holder === null);
}
console.log(sync(2), readNullable(0), readNullable(5));
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("struct-array-holes-and-nulls.ts"),
    });
    assert.match(emitted.cpp, /native_element_optional<true>\(/);
    assert.match(emitted.cpp, /native_element_optional\(/);
});

test("does not forcibly escape closures in (() => void) | false or Function places while isolating unknown places", () => {
    const source = `
class Counter {
    value: number;
    constructor(v: number) {
        this.value = v;
    }
    bump(n: number): number {
        this.value += n;
        return this.value;
    }
}
function sink(v: unknown): void {
    console.log(v);
}
function run(mode: number): number {
    const c1 = new Counter(1);
    const c2 = new Counter(2);
    const a1 = (c: Counter): void => {
        c.bump(1);
    };
    const a2 = (c: Counter): void => {
        c.bump(2);
    };
    const maybeCb: ((c: Counter) => void) | false =
        mode === 0 ? false : mode === 1 ? a1 : a2;
    const isCbFn = typeof maybeCb === "function";
    if (maybeCb) maybeCb(c1);

    const g1 = (c: Counter): number => c.bump(1);
    const g2 = (c: Counter): number => c.bump(3);
    const fnRef: Function = mode === 1 ? g1 : g2;
    const sum = mode === 1 ? g1(c2) : g2(c2);

    const u1 = (): number => 10;
    const u2 = (s: string): number => s.length;
    const box: unknown = mode === 1 ? u1 : u2;
    sink(box);
    return (
        c1.value +
        sum +
        (isCbFn ? 1 : 0) +
        (typeof fnRef === "function" ? 1 : 0)
    );
}
console.log(run(0), run(1), run(2));
`;
    const prog = createCompilerProgram(
        source,
        resolve("closure-grouping-callable-places.ts"),
    );
    const ir = lowerProgram(prog.program, prog.checker, prog.sourceFile);
    const storage = analyzeStorage(ir, prog.checker);
    const fn = ir.functions.find((f) => f.name === "run")!;
    const c1Local = fn.locals.find((l) => l.name === "c1")!;
    const c2Local = fn.locals.find((l) => l.name === "c2")!;
    const maybeCbLocal = fn.locals.find((l) => l.name === "maybeCb")!;
    const boxLocal = fn.locals.find((l) => l.name === "box")!;

    assert.equal(storage.representation(c1Local).kind, "struct");
    assert.equal(storage.representation(c2Local).kind, "struct");
    assert.equal(storage.representation(maybeCbLocal).kind, "variant");
    assert.equal(storage.representation(boxLocal).kind, "dynamic");

    const emitted = compileIrSource(source, {
        fileName: resolve("closure-grouping-callable-places.ts"),
    });
    assert.match(emitted.cpp, /bbl::ir::variant_type_of\(/);
});

test("unwraps optional native dictionary in elementRead via present_optional", () => {
    const source = `
interface Entry {
    value: number;
}
function lookup(
    dict: Record<string, Entry> | undefined,
    key: string,
): number {
    if (!dict) return -1;
    const hit = dict[key];
    return hit ? hit.value : 0;
}
const map: Record<string, Entry> = {};
map["a"] = { value: 42 };
console.log(lookup(map, "a"), lookup(undefined, "a"));
`;
    const emitted = compileIrSource(source, {
        fileName: resolve("optional-dictionary-element-read.ts"),
    });
    assert.match(
        emitted.cpp,
        /bbl::ir::record_find\(bbl::ir::present_optional\(/,
    );
});

test("a place typed as a primitive holds no object, and `a && b` gives no object of `a`", () => {
    const source = `
interface Entry { id: string; height: number }
const catalog: Entry[] = [{ id: "door", height: 3 }, { id: "gate", height: 5 }];
function byId(id: string): Entry | undefined { return catalog.find((each) => each.id === id); }
function first<T>(values: readonly T[]): T { return values[0]!; }
interface Pose { x: number }
interface Mount { pose?: Pose; list: number[] }
const mounts: Mount[] = [{ pose: { x: 4 }, list: [1, 2] }, { list: [] }];
const name: string = first(["door"]);
const pose: Pose = first([{ x: 9 }]);
const scale: number = first([2]);
function height(kind: string | undefined): number {
    const entry = (kind && byId(kind)) || byId("gate");
    return entry ? entry.height * scale : 0;
}
function reach(at: number): number {
    const mount = mounts[at];
    const pose = mount && mount.pose;
    const x = pose && pose.x;
    const size = mount && mount.list && mount.list.length;
    return (x ?? 100) + (size ?? 1000);
}
console.log(height(name), height(undefined), pose.x, reach(0), reach(1), reach(7));
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        resolve("primitive-places.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const report = analyzeStorage(ir, checker).report();
    assert.deepEqual(
        report.filter((line) =>
            /^allocation\t(object literal|array)/.test(line),
        ),
        [],
    );
    compileIrSource(source, { fileName: resolve("primitive-places.ts") });
});

test("an object rest is a native copy without the fields its pattern names", () => {
    const source = `
interface Deps { base: number; label?: string; on: (n: number) => number; tag?: string; list: number[] }
function make(deps: Deps): { run: (n: number) => number; tag?: string; list: number[] } {
    const { base, label = "none", ...rest } = deps;
    const made = { ...rest, twice: base * 2 };
    return { run: (n) => made.on(n) + made.twice + label.length, tag: made.tag, list: made.list };
}
const one = make({ base: 1, on: (n) => n + 1, list: [1, 2] });
const two = make({ base: 2, label: "two", on: (n) => n * 3, tag: "t", list: [3] });
console.log(one.run(4), one.tag, two.run(5), two.tag, two.list.length);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        resolve("object-rest.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    assert.deepEqual(
        analyzeStorage(ir, checker)
            .report()
            .filter((line) => /^(allocation|boxed)\t/.test(line)),
        [],
    );
    compileIrSource(source, { fileName: resolve("object-rest.ts") });
});

test("a proxy stays a native literal beside getters of the same names on other objects", () => {
    const program = (accessors: string) => `
interface House { cx: number; name: string }
const make = (at: number) => ({ get cx() { return at; }, get name() { return "other"; } });
const other = make(3);
const save: House = { cx: 1, name: "a" };
${accessors}
const live = { x: 5 };
const view = new Proxy(save, {
    get(target, key) {
        if (key === "cx") return live.x;
        return target[key as keyof House];
    },
    set() { return false; },
    deleteProperty() { return false; },
    defineProperty() { return false; },
}) as Readonly<House>;
console.log(view.cx, view.name, save.cx, other.cx, other.name);
`;
    const proxies = (source: string): number => {
        const { program, checker, sourceFile } = createCompilerProgram(
            source,
            resolve("proxied-literal.ts"),
        );
        const ir = lowerProgram(program, checker, sourceFile);
        spellLiteralProxies(ir, checker, programFlow(ir, checker));
        let found = 0;
        for (const fn of ir.functions)
            walkFunction(fn, (value) => {
                if (value.kind === "new-intrinsic" && value.name === "Proxy")
                    found++;
            });
        return found;
    };
    assert.equal(proxies(program("")), 0);
    // A copy would run the getter the program defines on the object itself.
    assert.equal(
        proxies(
            program(
                `Object.defineProperty(save, "name", { get: () => "defined", enumerable: true });`,
            ),
        ),
        1,
    );
});

test("a generic function given as a value has the types an optional or a member of its parameter tells", () => {
    const source = `
interface House { id: number; rooms: number }
interface Animal { id: number; name: string }
function kept<T extends { id: number }>(row: T | undefined): T[] { return row ? [{ ...row }] : []; }
function opened<T extends { id: number }>(box: { readonly held: T }): T { return { ...box.held }; }
const houses: (House | undefined)[] = [{ id: 1, rooms: 3 }];
const animals: (Animal | undefined)[] = [{ id: 5, name: "Tom" }];
console.log(houses.map(kept)[0]![0]!.rooms, animals.map(kept)[0]![0]!.name);
const homes: { readonly held: House }[] = [{ held: { id: 7, rooms: 2 } }];
const pets: { readonly held: Animal }[] = [{ held: { id: 8, name: "Rex" } }];
console.log(homes.map(opened)[0]!.rooms, pets.map(opened)[0]!.name);
`;
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        resolve("generic-values.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    specializeGenerics(ir, checker);
    const returned = (name: string): string[] =>
        ir.functions
            .filter((fn) => fn.name === name)
            .map((fn) => checker.typeToString(fn.returnType))
            .sort();
    assert.deepEqual(returned("kept"), ["Animal[]", "House[]"]);
    assert.deepEqual(returned("opened"), ["Animal", "House"]);
});

test("a primitive an assertion alone types is dynamic where the program tells its kind, and nowhere else", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        `interface Row { level?: number; name: string }
function read(input: unknown): string {
    const row = input as Row | undefined;
    const observed = row?.level;
    if (typeof row?.name !== "string") return typeof observed;
    const proven = row.name;
    const used = row.level!;
    return proven === "" ? "none" : proven + used.toFixed();
}
function own(row: Row): string {
    const typed = row.level;
    return typeof typed;
}
console.log(read({ level: "1", name: 2 }), read({ level: 1, name: "a" }), own({ level: 1, name: "b" }));
`,
        resolve("asserted-kinds.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const storage = analyzeStorage(ir, checker);
    const held = (name: string): string =>
        storage.representation(
            ir.functions
                .flatMap((fn) => fn.locals)
                .find((local) => local.name === name)!,
        ).kind;
    assert.equal(held("observed"), "dynamic");
    // `typeof row?.name` proves what `row.name` reads.
    assert.equal(held("proven"), "string");
    // What only computes with a value takes it checked.
    assert.equal(held("used"), "number");
    assert.equal(held("typed"), "optional");
});
