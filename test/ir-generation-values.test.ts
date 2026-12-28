/**
 * What generation folds of a program's values (src/ir/engine.ts,
 * src/ir/shader-builders.ts): each fold gives the value JavaScript computes,
 * or the compile refuses.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { engineProgram } from "./ir-fixture.js";

/** The segments of the sphere `call` creates in a program declaring `helpers`. */
function segments(helpers: string, call: string): string | undefined {
    const { cpp } = compileIrSource(
        helpers +
            engineProgram(`    addToScene(scene, ${call});`, {
                imports: [
                    "addToScene",
                    "createSphere",
                    "type EngineContext",
                    "type Mesh",
                ],
            }),
        { fileName: "generation-values.ts" },
    );
    return /SphereOptions\{(\d+)u,/.exec(cpp)?.[1];
}
const sphere = (value: string): string =>
    `createSphere(engine, { segments: ${value} })`;
const UNKNOWN_SEGMENTS = /createSphere's segments takes a number generation/;

test("a parameter generation binds takes its default where its argument is undefined", () => {
    assert.equal(
        segments(
            "const pick = (a: number | undefined = 9): number => (a === undefined ? 3 : a);\n",
            sphere("pick(undefined)"),
        ),
        "9",
    );
    // The record a helper returns.
    assert.equal(
        segments(
            "function make(count: number | undefined = 9): { count: number } { return { count }; }\n",
            sphere("make(undefined).count"),
        ),
        "9",
    );
    // A read of the parameter in the function itself.
    const ball =
        "function ball(engine: EngineContext, count: number = 9): Mesh { return createSphere(engine, { segments: count }); }\n";
    assert.equal(segments(ball, "ball(engine, undefined)"), "9");
    assert.equal(segments(ball, "ball(engine, 7)"), "7");
    assert.throws(
        () =>
            segments(
                `${ball}const known: number | undefined = Math.random() > 0.5 ? 4 : undefined;\n`,
                "ball(engine, known)",
            ),
        UNKNOWN_SEGMENTS,
    );
});

test("a call whose evaluation changes something is not folded into its value", () => {
    const counter = "let n = 0;\nfunction tick(): number { n++; return n; }\n";
    assert.throws(
        () =>
            segments(
                `${counter}function five(): number { const x = tick(); return 5; }\n`,
                sphere("five()"),
            ),
        UNKNOWN_SEGMENTS,
    );
    const make =
        "let n = 0;\nfunction make(): { count: number } { n++; return { count: 5 }; }\n";
    assert.throws(
        () => segments(make, sphere("make().count")),
        UNKNOWN_SEGMENTS,
    );
    // The declaration of the local holding the record runs the call.
    assert.equal(
        segments(`${make}const made = make();\n`, sphere("made.count")),
        "5",
    );
});
