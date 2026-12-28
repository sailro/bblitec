import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import {
    PartialEvaluator,
    type Callable,
    type ValueModel,
} from "../src/lowering/pinned-partial-evaluator.js";
import { sharedUpstreamStore } from "../src/upstream-source.js";

const MODULE = "src/fixture/partial.ts";

class FixtureContext extends LoweringContext {
    private readonly file: ts.SourceFile;
    constructor(source: string) {
        super(sharedUpstreamStore());
        this.file = ts.createSourceFile(
            MODULE,
            source,
            ts.ScriptTarget.Latest,
            true,
        );
    }
    override sourceFile(): ts.SourceFile {
        return this.file;
    }
}

/** A value generation holds, or a call target. */
type Value =
    | { k: "raw"; raw: unknown }
    | { k: "call"; callable: Callable<Value, Value> };

const model: ValueModel<Value, Value> = {
    raw: (raw) => ({ k: "raw", raw }),
    classify: (value) =>
        value.k === "raw" ? { k: "value", raw: value.raw } : { k: "function" },
    declared: (_name, value) => value,
    parameter: (value) => value,
    valueOf: (value) => value,
    assign: (_binding, _value, target) => model.refuse(target, "assignment"),
    builtin: (name) =>
        name === "undefined" ? { k: "raw", raw: undefined } : undefined,
    functionValue: (fn) => ({ k: "call", callable: { k: "function", ...fn } }),
    closure: (node, frame) => ({
        k: "call",
        callable: { k: "closure", node, ...frame },
    }),
    callable: (value) => (value.k === "call" ? value.callable : undefined),
    member: (owner, name) => ({
        k: "raw",
        raw:
            owner.k === "raw" &&
            typeof owner.raw === "object" &&
            owner.raw !== null
                ? Reflect.get(owner.raw, name)
                : undefined,
    }),
    element: (_owner, _index, at) => model.refuse(at, "element"),
    record: (entries) => ({
        k: "raw",
        raw: Object.fromEntries(
            entries.map(({ name, value }) => [
                name,
                value.k === "raw" ? value.raw : value,
            ]),
        ),
    }),
    refuse: (_node, what) => {
        throw new Error(`refused: ${what}`);
    },
};

function call(source: string, ...args: unknown[]): unknown {
    const evaluator = new PartialEvaluator(new FixtureContext(source), model);
    const result = evaluator.callPinned(
        MODULE,
        "run",
        args.map((raw) => ({ k: "raw", raw })),
    );
    return result.k === "raw" ? result.raw : result;
}

test("a parameter and a destructured binding take their defaults where the value is undefined", () => {
    const parameters =
        "function run(a: number, b = a * 2, c = 7) { return a + b * 10 + c * 100; }";
    assert.equal(call(parameters, 1), 721);
    assert.equal(call(parameters, 1, undefined, 0), 21);
    assert.equal(call(parameters, 1, 3), 731);
    assert.equal(
        call(
            "function run(options: { a?: number; b?: number }) { const { a = 4, b = 5 } = options; return a * 10 + b; }",
            { b: 6 },
        ),
        46,
    );
    assert.equal(
        call(
            "function run(list: number[]) { const [a = 1, b = 2] = list; return a * 10 + b; }",
            [3],
        ),
        32,
    );
    // `null` is a value: only `undefined` takes the default.
    assert.equal(
        call("function run(a: unknown = 4) { return a; }", null),
        null,
    );
    assert.equal(
        call(
            "function run(a: number) { const pick = (x: number, y = 9) => x + y; return pick(a); }",
            1,
        ),
        10,
    );
});

test("a rest parameter and a function expression's this refuse", () => {
    assert.throws(
        () =>
            call(
                "function run(...rest: number[]) { return rest.length; }",
                1,
                2,
            ),
        /refused: rest parameter/,
    );
    assert.throws(
        () =>
            call(
                "function run() { const read = function (this: unknown) { return this; }; return read(); }",
            ),
        /refused: this outside a method/,
    );
});
