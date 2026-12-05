import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { createCompilerProgram } from "../src/compiler/program.js";
import type {
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrStatement,
} from "../src/ir/model.js";
import { lowerProgram } from "../src/ir/frontend.js";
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
        find,
        type: (text: string) => checker.getTypeAtLocation(find(text)),
    };
}

function irFunction(
    name: string,
    declaration: ts.Node,
    returnType: ts.Type,
): IrFunction {
    return {
        id: 0,
        name,
        declaration,
        parameters: [],
        locals: [],
        captures: [],
        body: { statements: [] },
        returnType,
        async: false,
        generator: false,
    };
}

function local(
    fn: IrFunction,
    name: string,
    type: ts.Type,
    declaration: ts.Node,
): IrLocal {
    return {
        id: 0,
        name,
        type,
        declaration,
        function: fn,
        captured: false,
        reassigned: false,
    };
}

test("layouts flow through parameters, fields, array elements and callbacks", () => {
    const { checker, find, type } = checked(`
        interface Point { x: number }
        function read(at: Point): number { return at.x; }
        const a = { x: 1 };
        const b = { x: 2, y: 3 };
        read(a); read(b);
        const holder = { at: a };
        [a].map((each: Point) => each.x);
    `);
    const voidType = checker.getVoidType();
    const entry = irFunction("main", find("read(a)"), voidType);
    const reader = irFunction("read", find("read"), type("read(a)"));
    const mapper = irFunction(
        "each",
        find("(each: Point) => each.x"),
        type("each.x"),
    );
    const at = local(reader, "at", type("at"), find("at"));
    reader.parameters.push({ local: at, rest: false });
    const each = local(mapper, "each", type("each"), find("each"));
    mapper.parameters.push({ local: each, rest: false });
    const layout = (id: number, text: string, names: string[]): IrLayout => ({
        id,
        site: find(text),
        kind: "literal",
        fields: names.map((name) => ({
            name,
            type: type(name === "at" ? "a" : "1"),
        })),
    });
    const layoutA = layout(1, "{ x: 1 }", ["x"]);
    const layoutB = layout(2, "{ x: 2, y: 3 }", ["x", "y"]);
    const layoutHolder = layout(3, "{ at: a }", ["at"]);
    const a = local(entry, "a", type("a"), find("a"));
    const b = local(entry, "b", type("b"), find("b"));
    const holder = local(entry, "holder", type("holder"), find("holder"));
    const number = checker.getNumberType();
    const expr = (
        node: ts.Node,
        value: Record<string, unknown>,
    ): IrExpression =>
        ({
            node,
            type: checker.getTypeAtLocation(node),
            ...value,
        }) as IrExpression;
    const constant = (text: string): IrExpression =>
        expr(find(text), { kind: "constant", value: Number(text) });
    const read = (target: IrLocal): IrExpression =>
        expr(target.declaration, { kind: "local", local: target });
    const statements: IrStatement[] = [
        {
            kind: "declare",
            local: a,
            initializer: expr(find("{ x: 1 }"), {
                kind: "object",
                layout: layoutA,
                fields: [constant("1")],
            }),
        },
        {
            kind: "declare",
            local: b,
            initializer: expr(find("{ x: 2, y: 3 }"), {
                kind: "object",
                layout: layoutB,
                fields: [constant("2"), constant("3")],
            }),
        },
        {
            kind: "expression",
            value: expr(find("read(a)"), {
                kind: "call",
                callee: { kind: "function", function: reader },
                arguments: [{ value: read(a), spread: false }],
                optional: false,
            }),
        },
        {
            kind: "expression",
            value: expr(find("read(b)"), {
                kind: "call",
                callee: { kind: "function", function: reader },
                arguments: [{ value: read(b), spread: false }],
                optional: false,
            }),
        },
        {
            kind: "declare",
            local: holder,
            initializer: expr(find("{ at: a }"), {
                kind: "object",
                layout: layoutHolder,
                fields: [read(a)],
            }),
        },
        {
            kind: "expression",
            value: expr(find("[a].map((each: Point) => each.x)"), {
                kind: "call",
                callee: {
                    kind: "intrinsic",
                    name: "Array.prototype.map",
                    receiver: expr(find("[a]"), {
                        kind: "array",
                        elements: [{ value: read(a), spread: false }],
                    }),
                    optional: false,
                },
                arguments: [
                    {
                        value: expr(find("(each: Point) => each.x"), {
                            kind: "closure",
                            function: mapper,
                        }),
                        spread: false,
                    },
                ],
                optional: false,
            }),
        },
    ];
    entry.body.statements.push(...statements);
    const fieldRead = expr(find("at.x"), {
        kind: "property",
        object: read(at),
        name: "x",
        optional: false,
    });
    reader.body.statements.push({ kind: "return", value: fieldRead });
    const heldRead = expr(find("{ at: a }"), {
        kind: "property",
        object: read(holder),
        name: "at",
        optional: false,
    });
    entry.body.statements.push({ kind: "expression", value: heldRead });
    const storage = analyzeStorage(
        {
            entry,
            modules: [],
            startup: [],
            functions: [entry, reader, mapper],
            classes: [],
            layouts: [layoutA, layoutB, layoutHolder],
            erasedBrowser: [],
        },
        checker,
    );
    assert.deepEqual(
        storage.layouts(at).map((each) => each.id),
        [1, 2],
    );
    assert.deepEqual(
        storage.layouts(each).map((each) => each.id),
        [1],
    );
    assert.deepEqual(
        storage.layouts(heldRead).map((each) => each.id),
        [1],
    );
    assert.deepEqual(
        storage
            .layouts({ layout: layoutHolder, field: layoutHolder.fields[0]! })
            .map((each) => each.id),
        [1],
    );
    // Literals of different keys held together are one native struct.
    assert.deepEqual(storage.representation(at), {
        kind: "struct",
        id: 1,
        absent: "none",
    });
    assert.deepEqual(representationOf(checker, number), { kind: "number" });
});

test("a value whose type mixes kinds is dynamic; a nullable object keeps its absence", () => {
    const { checker, type } = checked(`
        declare const mixed: string | number;
        declare const maybe: { x: number } | undefined;
        declare const list: number[] | null;
        declare const callback: (value: number) => string;
        console.log(mixed, maybe, list, callback);
    `);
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
        `type Spec = (number | string)[];
const specs: Spec[] = [[1, "a"], [2, "b"]];
const label: string | number = Math.random() > 0.5 ? "x" : 1;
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
    // A tuple's elements, of no one native kind, decide its array.
    assert.match(
        shown,
        /^allocation\tarray at ir-storage\.ts:2:24\tits elements are of no one native kind$/m,
    );
    // A local's type mixing kinds.
    assert.match(
        shown,
        /^local\tlabel at ir-storage\.ts:3:7\tits type, string \| number$/m,
    );
    // An object given to a use native code does not spell.
    assert.match(
        shown,
        /^allocation\tobject literal at ir-storage\.ts:4:15\ta use native code does not spell: local in CallExpression console\.log at ir-storage\.ts:5:\d+$/m,
    );
});
