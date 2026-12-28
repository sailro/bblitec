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

/** The value a program declaring `helpers`, then running `inner`, composes into a shader's `mark`. */
function shaderMark(helpers: string, inner: string, mark: string): string {
    const { manifest } = compileIrSource(
        helpers +
            engineProgram(
                `${inner}
    const ball = createSphere(engine, { segments: 8 });
    ball.material = createShaderMaterial({
        name: "mark",
        vertexSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);let mark = \${${mark}};return out;}\`,
        fragmentSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(1.0);}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
    addToScene(scene, ball);`,
                {
                    imports: [
                        "addToScene",
                        "createSphere",
                        "createShaderMaterial",
                    ],
                },
            ),
        { fileName: "generation-values.ts" },
    );
    const [, value] =
        /let mark = ([^;]*);/.exec(JSON.stringify(manifest)) ?? [];
    assert.ok(value !== undefined, "no composed mark");
    return value;
}
const UNKNOWN_SOURCE = /vertexSource is not a value generation knows here/;

test("a shader source reads a literal as the program leaves it, or is refused", () => {
    const n = "defs.N.toFixed(1)";
    const joined = 'defs.join("+")';
    const patch = "function patch(o: { N: number }): void { o.N = 8; }\n";
    const known: readonly (readonly [string, string, string, string])[] = [
        ["", "const defs = { N: 4 };", n, "4.0"],
        ["const defs = { N: 4 };\n", "", n, "4.0"],
        ["", 'const defs = ["1.0"]; defs.push("2.0");', joined, "1.0+2.0"],
        ["", "let at = 4; at = 8;", "at.toFixed(1)", "8.0"],
        // Another list changes; no read of this one does.
        [
            'const defs = [{ N: "4.0" }]; const others = [{ M: 1 }]; others.push({ M: 2 });\n',
            "",
            'defs.map((each) => each.N).join("")',
            "4.0",
        ],
        [
            "",
            "const defs = [{ N: 4 }]; const at = defs.find((each) => each.N === 4)!.N;",
            "defs[0]!.N.toFixed(1)",
            "4.0",
        ],
    ];
    for (const [helpers, inner, mark, value] of known)
        assert.equal(shaderMark(helpers, inner, mark), value, helpers + inner);
    const changed: readonly (readonly [string, string])[] = [
        ["const defs = { N: 4 }; const d = defs; d.N = 8;", n],
        ["const defs = { N: 4 }; const d = defs; d.N++;", n],
        ["const defs = { N: 4 }; patch(defs);", n],
        ["const defs = { N: 4 }; Object.assign(defs, { N: 8 });", n],
        ["const defs = { N: 4 }; const held = { defs }; held.defs.N = 8;", n],
        [
            "const make = () => ({ N: 4 }); const defs = make(); const d = defs; d.N = 8;",
            n,
        ],
        [
            "const defs = [{ N: 4 }]; const d = defs.find((each) => each.N === 4)!; d.N = 8;",
            "defs[0]!.N.toFixed(1)",
        ],
        [
            "const defs = [{ N: 4 }]; defs.find((each) => each.N === 4)!.N = 8;",
            "defs[0]!.N.toFixed(1)",
        ],
        [
            "const d = { N: 4 }; const defs = [d]; d.N = 8;",
            'defs.map((each) => each.N).join("")',
        ],
        ["const defs = { a: { N: 4 } }; defs.a.N = 8;", "defs.a.N.toFixed(1)"],
        ["const defs = [4]; const d = defs; d[0] = 8;", "defs[0]!.toFixed(1)"],
        ['const defs = ["1.0"]; const d = defs; d.push("2.0");', joined],
        [
            'const defs = { a: ["1.0"] }; defs.a.push("2.0");',
            'defs.a.join("+")',
        ],
    ];
    for (const [program, mark] of changed) {
        // Declared beside the function creating the material, and in it.
        assert.throws(
            () => shaderMark(`${patch}${program}\n`, "", mark),
            UNKNOWN_SOURCE,
            program,
        );
        assert.throws(
            () => shaderMark(patch, program, mark),
            UNKNOWN_SOURCE,
            program,
        );
    }
    // A builder generation would run reads the record as its module builds it.
    assert.throws(
        () =>
            shaderMark(
                "const defs = { N: 4 }; const d = defs; d.N = 8;\nfunction text(): string { return `${defs.N.toFixed(1)}`; }\n",
                "",
                "text()",
            ),
        UNKNOWN_SOURCE,
    );
    for (const inner of [
        "let at = 4; at++;",
        "let at = 4; const raise = () => { at = 8; }; raise();",
    ])
        assert.throws(
            () => shaderMark("", inner, "at.toFixed(1)"),
            UNKNOWN_SOURCE,
            inner,
        );
});
