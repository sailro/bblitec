import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { ClassHierarchy } from "../src/compiler/class-members.js";
import {
    EvaluationOrder,
    footprintsConflict,
    touchesNoState,
} from "../src/compiler/evaluation-order.js";
import { createCompilerProgram } from "../src/compiler/program.js";

// What code reads and writes, one model for two questions: the operands of
// one expression (`operandsToPin`) and the order JavaScript defers code in
// (`footprint`).

/** No element holds another. */
const apart = (): boolean => false;

function analysis(source: string) {
    const frontend = createCompilerProgram(
        source,
        resolve("evaluation-order.ts"),
    );
    const order = new EvaluationOrder(
        frontend.checker,
        new ClassHierarchy(frontend.checker, frontend.program),
    );
    const functions = new Map(
        frontend.sourceFile.statements.flatMap((statement) =>
            ts.isFunctionDeclaration(statement) && statement.name
                ? [[statement.name.text, statement] as const]
                : [],
        ),
    );
    const footprint = (name: string) => {
        const declaration = functions.get(name);
        assert.ok(declaration, name);
        return order.footprint([{ node: declaration }]);
    };
    const initializer = (name: string): ts.Expression => {
        for (const statement of frontend.sourceFile.statements)
            if (ts.isVariableStatement(statement))
                for (const declaration of statement.declarationList
                    .declarations)
                    if (
                        ts.isIdentifier(declaration.name) &&
                        declaration.name.text === name &&
                        declaration.initializer
                    )
                        return declaration.initializer;
        assert.fail(name);
    };
    return { order, footprint, initializer };
}

test("objects of two families never meet; any object meets every family", () => {
    const { footprint } = analysis(`
const canvas = document.getElementById("view") as HTMLCanvasElement;
const panel = document.getElementById("panel") as HTMLDivElement;
const values: number[] = [];
const state = { x: 0 };
export function writesCanvas(): void { canvas.width = 2; }
export function readsCanvas(): number { return canvas.width; }
export function writesPanel(): void { panel.textContent = "x"; }
export function readsPage(): number { return document.body.childElementCount; }
export function writesValues(): void { values.push(1); }
export function writesState(): void { state.x = 1; }`);
    const conflict = (a: string, b: string): boolean =>
        footprintsConflict(footprint(a), footprint(b), apart);
    assert.ok(conflict("writesCanvas", "readsCanvas"));
    assert.ok(!conflict("writesCanvas", "writesPanel"));
    assert.ok(conflict("writesPanel", "readsPage"));
    assert.ok(!conflict("writesValues", "writesCanvas"));
    assert.ok(conflict("writesState", "writesCanvas"));
    assert.ok(conflict("writesState", "writesValues"));
});

test("an object only one run reaches is its own until it is handed on", () => {
    const { footprint } = analysis(`
const kept: { n: number }[] = [];
export function local(): () => number {
    const box = { n: 0 };
    box.n = 1;
    return (): number => box.n;
}
export function handedOn(): void {
    const box = { n: 0 };
    kept.push(box);
    box.n = 1;
}
export function selectedOut(flag: boolean): void {
    const box = { n: 0 };
    const pick = () => (flag ? box : kept[0]);
    kept.push(pick());
    box.n = 1;
}
export function eitherOut(): void {
    const box = { n: 0 };
    const pick = () => box || kept[0];
    kept.push(pick());
    box.n = 1;
}
export function readBackOut(): void {
    const box = { n: 0 };
    kept.push([box].concat()[0]!);
    box.n = 1;
}`);
    assert.ok(touchesNoState(footprint("local")));
    // What a closure returns escapes, a selected operand included, and so
    // does what is read back out of a literal or result holding it.
    for (const name of [
        "handedOn",
        "selectedOut",
        "eitherOut",
        "readBackOut",
    ]) {
        const handed = footprint(name);
        assert.ok(handed.writes.objects.has("data"), name);
        assert.ok(handed.writes.objects.has("objects"), name);
    }
});

test("the clock is state no code writes; the random sequence is written by each draw", () => {
    const { footprint } = analysis(`
export function now(): number { return Date.now(); }
export function draw(): number { return Math.random(); }`);
    assert.ok(!touchesNoState(footprint("now")));
    assert.ok(!footprintsConflict(footprint("now"), footprint("now"), apart));
    assert.ok(footprintsConflict(footprint("draw"), footprint("draw"), apart));
    assert.ok(!footprintsConflict(footprint("now"), footprint("draw"), apart));
});

test("waiting and a library operation's own work are the operand question's alone", () => {
    const { order, footprint, initializer } = analysis(`
export async function waits(): Promise<void> { await null; }
export function fetches(): Promise<Response> { return fetch("data.json"); }
const fetched = [fetch("data.json"), fetch("other.json")];
const waited = async () => [await null, await null];`);
    assert.ok(touchesNoState(footprint("waits")));
    assert.ok(touchesNoState(footprint("fetches")));
    // Two such operands keep their order: the first is pinned.
    const fetched = initializer("fetched");
    const waited = initializer("waited");
    assert.ok(ts.isArrowFunction(waited));
    for (const operands of [fetched, waited.body]) {
        assert.ok(ts.isArrayLiteralExpression(operands));
        assert.deepEqual(order.operandsToPin(operands.elements), [true, false]);
    }
});

test("a library call writes the object it fills; a namespace is no state; a page function changes the page", () => {
    const { order, footprint, initializer } = analysis(`
const target = { a: 1 };
export function assigns(): void { Object.assign(target, { a: 2 }); }
export function largest(a: number, b: number): number { return Math.max(a, b); }
export function logs(): void { console.log("x"); }
const pair = [target.a, Object.assign(target, { a: 2 }).a];`);
    assert.ok(footprint("assigns").writes.objects.has("objects"));
    assert.ok(touchesNoState(footprint("largest")));
    assert.ok(footprint("logs").writes.objects.has("page"));
    const pair = initializer("pair");
    assert.ok(ts.isArrayLiteralExpression(pair));
    assert.deepEqual(order.operandsToPin(pair.elements), [true, false]);
});

test("a method's callers are every call its dispatch may reach, unless a use no call names may run it", () => {
    const callers = (use: string, method = "start") => {
        const frontend = createCompilerProgram(
            `class Game {
    start(): void {}
    toString(): string { return "game"; }
}
class Arcade extends Game {}
const game: Game = new Arcade();
${use}`,
            resolve("evaluation-order.ts"),
        );
        const order = new EvaluationOrder(
            frontend.checker,
            new ClassHierarchy(frontend.checker, frontend.program),
        );
        let declaration: ts.MethodDeclaration | undefined;
        ts.forEachChild(frontend.sourceFile, function find(node): void {
            if (
                ts.isMethodDeclaration(node) &&
                ts.isClassLike(node.parent) &&
                ts.isIdentifier(node.name) &&
                node.name.text === method
            )
                declaration = node;
            ts.forEachChild(node, find);
        });
        assert.ok(declaration);
        return order.methodCallers(declaration)?.map((call) => call.getText());
    };
    assert.deepEqual(callers("game.start();"), ["game.start()"]);
    // A receiver typed by structure may hold the class; one that cannot is no caller.
    assert.deepEqual(
        callers(
            "const starter: { start(): void } = game;\nstarter.start();\nconst timer = { start(n: number): number { return n; } };\ntimer.start(1);",
        ),
        ["starter.start()"],
    );
    assert.equal(callers("const start = game.start;"), undefined);
    assert.equal(callers("const { start } = game;"), undefined);
    assert.equal(callers("game.start.call(game);"), undefined);
    // Library code may call what the type it is handed as declares.
    assert.equal(callers("void new ReadableStream(game);"), undefined);
    // The language calls its protocols on any object.
    assert.equal(callers("void `${game}`;", "toString"), undefined);
});

test("a page lookup reads the element it finds by id, or the whole page; a read-only method writes nothing", () => {
    const { footprint } = analysis(`
const label = document.getElementById("label") as HTMLDivElement;
export function findsPlay(): HTMLElement | null { return document.getElementById("play"); }
export function findsAny(): Element | null { return document.querySelector(".item"); }
export function writesLabel(): void { label.textContent = "x"; }
export function readsTitle(): string | null { return label.getAttribute("title"); }`);
    assert.ok(
        !footprintsConflict(
            footprint("findsPlay"),
            footprint("writesLabel"),
            apart,
        ),
    );
    assert.ok(
        footprintsConflict(
            footprint("findsAny"),
            footprint("writesLabel"),
            apart,
        ),
    );
    // A write to an element changes the elements inside it.
    assert.ok(
        footprintsConflict(
            footprint("findsPlay"),
            footprint("writesLabel"),
            (outer, inner) => outer === "label" && inner === "play",
        ),
    );
    assert.equal(footprint("readsTitle").writes.objects.size, 0);
    assert.ok(footprint("readsTitle").reads.objects.has("page:label"));
});

test("a query bag's lookups read it; its setters write it", () => {
    const { footprint, order, initializer } = analysis(`
const query = new URLSearchParams(location.search);
const scaled = (name: string, fallback: number): number => {
    const text = query.get(name);
    return text !== null && Number.isFinite(Number(text)) ? Number(text) : fallback;
};
export function looksUp(): boolean { return query.has("scale") && query.getAll("scale").length > 0 && query.get("scale") !== "" && query.toString() !== ""; }
export function sets(): void { query.set("scale", "2"); }
export const options = { size: scaled("size", 1024), bias: scaled("bias", 0.001), unread: scaled("normal", 0.02) };`);
    assert.equal(footprint("looksUp").writes.objects.size, 0);
    assert.ok(footprint("looksUp").reads.objects.size > 0);
    assert.ok(footprint("sets").writes.objects.size > 0);
    // Lookups of one bag need no order among themselves.
    const literal = initializer("options");
    assert.ok(ts.isObjectLiteralExpression(literal));
    assert.deepEqual(
        order.operandsToPin(
            literal.properties.map((property) =>
                ts.isPropertyAssignment(property)
                    ? property.initializer
                    : property,
            ),
        ),
        [false, false, false],
    );
});

test("a compile's attempts share their program's subclass index and evaluation-order analysis", () => {
    const frontend = createCompilerProgram(
        "class Base {} class Derived extends Base {} class Leaf extends Derived {}",
        resolve("program-caches.ts"),
    );
    const base = frontend.sourceFile.statements.find(ts.isClassDeclaration)!;
    // Each attempt makes its own hierarchy: the program's index is walked once.
    const first = new ClassHierarchy(frontend.checker, frontend.program);
    const second = new ClassHierarchy(frontend.checker, frontend.program);
    assert.equal(first.subclasses(base), second.subclasses(base));
    assert.deepEqual(
        second
            .concreteClasses(base)
            .map((declaration) => declaration.name?.text),
        ["Base", "Derived", "Leaf"],
    );
    // One analysis per checker and engine resolver.
    const engine = () => {
        throw new Error("no engine call in this program");
    };
    const order = EvaluationOrder.ofProgram(frontend.checker, first, engine);
    assert.equal(
        EvaluationOrder.ofProgram(frontend.checker, second, engine),
        order,
    );
    const otherEngine = () => {
        throw new Error("no engine call in this program");
    };
    assert.notEqual(
        EvaluationOrder.ofProgram(frontend.checker, first, otherEngine),
        order,
    );
});

test("which variables code writes asks nothing of the engine's bodies", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        `import { createBox, createEngine, onBeforeRender, createSceneContext } from "babylon-lite";
const engine = await createEngine(document.getElementById("view") as HTMLCanvasElement);
const scene = createSceneContext(engine);
let boxes = 0;
let frames = 0;
function make(): void { createBox(engine, 1); boxes++; }
function count(): void { onBeforeRender(scene, () => { frames++; }); }`,
        resolve("evaluation-order.ts"),
    );
    const order = new EvaluationOrder(
        checker,
        new ClassHierarchy(checker, program),
        () => assert.fail("the engine's bodies were read"),
    );
    const named = (name: string): { node: ts.Node; symbol: ts.Symbol } => {
        const symbol = checker
            .getSymbolsInScope(
                sourceFile,
                ts.SymbolFlags.Variable | ts.SymbolFlags.Function,
            )
            .find((each) => each.name === name);
        assert.ok(symbol?.valueDeclaration, name);
        return { node: symbol.valueDeclaration, symbol };
    };
    const writes = (fn: string, variable: string): boolean =>
        order.writesVariable({ node: named(fn).node }, named(variable).symbol);
    assert.ok(writes("make", "boxes"));
    assert.ok(!writes("make", "frames"));
    // A function the engine is handed may run.
    assert.ok(writes("count", "frames"));
    assert.ok(!writes("count", "boxes"));
});
