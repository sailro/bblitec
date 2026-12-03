import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { createCompilerProgram } from "../src/compiler/program.js";
import { functionOwner, functionOwnerName } from "../src/compiler/syntax.js";
import { compileIrSource, IrRefusals } from "../src/ir/compile.js";
import { RefusalInventory, type RefusedEntry } from "../src/ir/inventory.js";
import { IrRefusal, refusalOrigin } from "../src/ir/refusal.js";

// Independent refusals of the frontend and of emission, each followed by
// code that still lowers: constructs refused by design (a namespace, a
// top-level `this`, `eval`, which no native program has), so coverage
// growing elsewhere keeps them refused.
const refusing = `namespace N { export const x = 1; }
let total = 0;
const t = this;
const evaluated: unknown = eval("1");
total += 1;
console.log(total, t, evaluated);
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
                "The library operation eval is not spelled yet.",
                4,
                'const evaluated: unknown = eval("1");',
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
const evaluated: unknown = eval("1");
console.log(made, again, evaluated);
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
        // `eval` is the default library's.
        "The library operation eval is not spelled yet.": [
            "engine/platform",
            1,
            1,
            1,
        ],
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
    // The entry's first refusal blocks it: the one a compile stops at.
    assert.deepEqual(
        report.classes
            .filter((each) => each.blocks > 0)
            .map((each) => [each.construct, each.entries, each.blocks]),
        [[entry.refusals[0]?.construct, 1, 1]],
    );
    // In throw mode, the compile stops at that refusal.
    assert.throws(
        () => compileIrSource(source, { fileName: "ir-inventory.ts" }),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.construct === entry.refusals[0]?.construct,
    );
});

test("groups the engine's refusals as engine and platform work, whatever their site", () => {
    // A test-only refusal of engine origin at a site naming no library
    // declaration: the site alone would group it as language.
    const { checker, sourceFile } = createCompilerProgram(
        "function later(): number {\n    return 1;\n}\nlater();\n",
        "ir-inventory-origin.ts",
    );
    const site = sourceFile.statements[0];
    assert.ok(site);
    const refusal = refusalOrigin(
        "engine",
        () => new IrRefusal(site, "an engine-origin test refusal", "test"),
    );
    const inventory = new RefusalInventory(".");
    inventory.add(
        "ir-inventory-origin.ts",
        new IrRefusals(
            { value: undefined, refusals: [{ refusal, unit: site }] },
            checker,
            [sourceFile],
        ),
    );
    assert.deepEqual(
        inventory
            .report()
            .classes.map((each) => [each.construct, each.group, each.weight]),
        [["an engine-origin test refusal", "engine/platform", 3]],
    );
});

test("an option the IR pipeline does not take refuses at the entry, first, the stages going on", () => {
    let refused: IrRefusals | undefined;
    try {
        compileIrSource(
            refusing,
            {
                fileName: "ir-inventory.ts",
                deferredCapabilities: "runtime-throw",
            },
            "collect",
        );
    } catch (error) {
        if (!(error instanceof IrRefusals)) throw error;
        refused = error;
    }
    assert.ok(refused);
    assert.deepEqual(
        refused.refusals.map(({ refusal }) => refusal.construct).slice(0, 2),
        [
            "The IR pipeline does not compile with the '…' option yet.",
            "a namespace",
        ],
    );
    assert.match(
        refused.refusals[0]?.refusal.detail ?? "",
        /'deferredCapabilities' option/,
    );
    assert.ok(refused.modules);
    assert.throws(
        () =>
            compileIrSource(refusing, {
                fileName: "ir-inventory.ts",
                deferredCapabilities: "runtime-throw",
            }),
        (error: unknown) =>
            error instanceof IrRefusal &&
            /'deferredCapabilities' option/.test(error.detail),
    );
});

test("an entry's refusals as plain data tally as the refusals themselves", () => {
    const direct = new RefusalInventory(".");
    direct.add("ir-inventory.ts", collected(refusing));
    const plain = new RefusalInventory(".");
    const written: RefusedEntry = JSON.parse(
        JSON.stringify(plain.refused(collected(refusing))),
    ) as RefusedEntry;
    plain.addRefused("ir-inventory.ts", written);
    assert.deepEqual(plain.report(), direct.report());
});
