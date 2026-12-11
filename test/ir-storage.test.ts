import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { createCompilerProgram } from "../src/compiler/program.js";
import type { IrExpression, IrLayout, IrLocal } from "../src/ir/model.js";
import { lowerProgram } from "../src/ir/frontend.js";
import { compileIrSource } from "../src/ir/compile.js";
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
[a].map((each: Point) => each.x);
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
    assert.deepEqual(ids(storage.layouts(parameter("each"))), [layoutA.id]);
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
    // A literal a library operation reads is a dynamic object.
    assert.notEqual(held("shown").kind, "struct");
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

test("reports why storage holds each value dynamically", () => {
    const fileName = resolve("ir-storage.ts");
    const { program, checker, sourceFile } = createCompilerProgram(
        `type Spec = (number | RegExp)[];
const specs: Spec[] = [[1, /a/], [2, /b/]];
const label: string | RegExp = Math.random() > 0.5 ? "x" : /a/;
const point = { x: 1 };
console.log(specs.length, label, point.x, point);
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
        /^allocation\tarray at ir-storage\.ts:2:24\tits elements are of no one native kind$/m,
    );
    // A local's type mixing an untracked library object with a primitive.
    assert.match(
        shown,
        /^local\tlabel at ir-storage\.ts:3:7\tits type, string \| RegExp$/m,
    );
    // An object given to a use native code does not spell.
    assert.match(
        shown,
        /^allocation\tobject literal at ir-storage\.ts:4:15\ta use native code does not spell: local in CallExpression console\.log at ir-storage\.ts:5:\d+$/m,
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
    assert.match(emitted.cpp, /bbl::ir::calls_method\(/);
    assert.match(emitted.cpp, /bbl::ir::calls_tagged_closure</);
    assert.match(emitted.cpp, /bbl::js::make_tagged_closure\(/);
    assert.doesNotMatch(emitted.cpp, /bbl::ir::call_method\(/);
});
