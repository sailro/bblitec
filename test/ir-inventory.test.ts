import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { functionOwner, functionOwnerName } from "../src/compiler/syntax.js";
import { compileIrSource, IrRefusals } from "../src/ir/compile.js";
import { RefusalInventory } from "../src/ir/inventory.js";
import { IrRefusal } from "../src/ir/refusal.js";

// Independent refusals of the frontend and of emission, each followed by
// code that still lowers.
const refusing = `namespace N { export const x = 1; }
let total = 0;
const t = this;
function* count(): Generator<number> {
    yield 1;
    yield 2;
}
const pattern = /a+/;
total += 1;
console.log(total, t, pattern);
`;

function collected(source: string): IrRefusals {
    try {
        compileIrSource(source, { fileName: "ir-inventory.ts" }, "collect");
    } catch (error) {
        if (error instanceof IrRefusals) return error;
        throw error;
    }
    assert.fail("A program with refusals yields no result in collect mode.");
}

test("collect mode reports every refused construct, past each, and yields no result", () => {
    const refused = collected(refusing);
    assert.equal(refused.stopped, undefined);
    assert.deepEqual(
        refused.refusals.map(({ refusal, unit }) => [
            refusal.construct,
            refusal.line,
            unit.getSourceFile().text.slice(unit.getStart(), unit.end),
        ]),
        [
            ["a namespace", 1, "namespace N { export const x = 1; }"],
            ["`this` at a module's top level", 3, "const t = this;"],
            [
                "A generator function is not spelled yet.",
                4,
                "function* count(): Generator<number> {\n    yield 1;\n    yield 2;\n}",
            ],
            [
                "A regular expression is not spelled yet.",
                8,
                "const pattern = /a+/;",
            ],
        ],
    );
    // Off by default: the first refusal throws.
    assert.throws(
        () => compileIrSource(refusing, { fileName: "ir-inventory.ts" }),
        (error: unknown) =>
            error instanceof IrRefusal && error.construct === "a namespace",
    );
});

test("collect mode yields the result of a program it refuses nothing of", () => {
    const { cpp } = compileIrSource(
        "let total = 0;\ntotal += 1;\n",
        { fileName: "ir-inventory.ts" },
        "collect",
    );
    assert.match(cpp, /entry\(\)/);
});

test("names the owner of a site at a whole file, or in one, its module", () => {
    const file = ts.createSourceFile(
        "owner.ts",
        "const a = 1;\nfunction f() { return a; }\n",
        ts.ScriptTarget.Latest,
        true,
    );
    const [statement, declaration] = file.statements;
    assert.ok(
        statement && declaration && ts.isFunctionDeclaration(declaration),
    );
    assert.equal(functionOwnerName(functionOwner(file)), "<module>");
    assert.equal(functionOwnerName(functionOwner(statement)), "<module>");
    const returned = declaration.body?.statements[0];
    assert.ok(returned);
    assert.equal(functionOwnerName(functionOwner(returned)), "f");
});

test("the inventory weighs each skipped line once, a cascade's for its cause", () => {
    const source = `function base(): new () => object { return class {}; }
class Derived extends base() {
    value = 1;
}
const made = new Derived();
const again = new Derived();
const pattern = /a+/;
console.log(made, again, pattern);
`;
    const inventory = new RefusalInventory(".");
    const refused = collected(source);
    inventory.add("ir-inventory.ts", refused);
    const report = inventory.report();
    const [entry] = report.entries;
    assert.ok(entry);
    const weights = new Map(
        report.classes.map((each) => [
            each.construct,
            [each.group, each.occurrences, each.sites, each.weight],
        ]),
    );
    // The class's three lines and the two statements constructing it, which
    // refuse as its cascades; each other refusal its own statement's line.
    assert.deepEqual(Object.fromEntries(weights), {
        "a class extending what is neither a program class declared before it nor a library class":
            ["language", 1, 1, 5],
        "a read of a binding a skipped unit declares": ["cascade", 2, 2, 0],
        "a class expression": ["language", 1, 1, 1],
        "A regular expression is not spelled yet.": ["language", 1, 1, 1],
    });
    const extending = entry.refusals.findIndex(
        (each) => each.unit[0] === 2 && each.unit[1] === 4,
    );
    assert.deepEqual(
        entry.refusals
            .filter((each) => each.group === "cascade")
            .map((each) => [each.line, each.cascadeOf]),
        [
            [5, extending],
            [6, extending],
        ],
    );
    assert.deepEqual(entry.lines, { reached: 9, skipped: 7, lowered: 2 });
    assert.deepEqual(report.lines, entry.lines);
});

test("groups the engine's refusals as engine and platform work, whatever their site", () => {
    const refused =
        collected(`import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

async function later(): Promise<number> {
    return 1;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
}

main().catch(console.error);
void later();
`);
    const inventory = new RefusalInventory(".");
    inventory.add("ir-inventory.ts", refused);
    const later = inventory
        .report()
        .classes.find(
            (each) =>
                each.construct ===
                "An async function in an engine program is not spelled yet.",
        );
    assert.ok(later);
    assert.equal(later.group, "engine/platform");
    assert.equal(later.first[0]?.line, 3);
});
