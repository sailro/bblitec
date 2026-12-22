import assert from "node:assert/strict";
import test from "node:test";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import {
    emitNativeWgslProgram,
    specializeNoDiscardFragment,
} from "../src/shader-wgsl-emitter.js";
import type { ShaderMaterialProgramSource } from "../src/shader-material-programs.js";

const vertexOutput = `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) tint: vec4<f32>,
};`;

const fragmentInput = `
struct FragmentInput {
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) tint: vec4<f32>,
};`;

function vertexSource(body: string): string {
    return `${vertexOutput}
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
${body}
    return out;
}
`;
}

function makeProgram(options: {
    vertexSource: string;
    fragmentSource: string;
    uniforms?: string[];
}): ShaderMaterialProgramSource {
    return {
        name: "test-shader",
        vertexSource: options.vertexSource,
        fragmentSource: options.fragmentSource,
        attributes: ["position", "uv"],
        uniforms: options.uniforms ?? [],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
    };
}

/**
 * The interstage `@location` rows a stage declares, in declaration order: the
 * ones of the vertex stage's output struct, or of the fragment stage's inputs.
 */
function locations(wgsl: string): string[] {
    const stageOutput = [...wgsl.matchAll(/struct \w+ \{[^}]*\}/g)]
        .map(([text]) => text)
        .find((text) => text.includes("@builtin(position)"));
    return [
        ...(stageOutput ?? wgsl).matchAll(/@location\((\d+)\) (\w+): /g),
    ].map(([, location, name]) => `${location}:${name}`);
}

test("drops a varying the fragment never reads from both stages", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: vertexSource(
                "    out.tint = vec4<f32>(input.uv, 0.0, 1.0);",
            ),
            fragmentSource: `${fragmentInput}
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    return vec4<f32>(input.uv, 0.0, 1.0) * input.tint;
}
`,
        }),
    );
    const vertex = emitNativeWgslProgram(program, "vertex");
    const fragment = emitNativeWgslProgram(program, "fragment");

    // The surviving rows keep their locations: nothing is renumbered.
    assert.deepEqual(locations(vertex), ["0:uv", "2:tint"]);
    assert.deepEqual(locations(fragment), ["0:uv", "2:tint"]);
    assert.doesNotMatch(fragment, /worldPos/);
    // The store of the dropped output reads the stage's inputs alone.
    assert.doesNotMatch(vertex, /out\.worldPos =/);
    assert.match(vertex, /out\.uv = input\.uv;/);
});

test("keeps a varying a helper reads through the input struct", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: vertexSource(
                "    out.tint = vec4<f32>(input.uv, 0.0, 1.0);",
            ),
            fragmentSource: `${fragmentInput}
fn shade(surface: FragmentInput) -> vec4<f32> {
    return vec4<f32>(surface.worldPos, 1.0);
}
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    return shade(input) * input.tint;
}
`,
        }),
    );
    assert.deepEqual(locations(emitNativeWgslProgram(program, "vertex")), [
        "1:worldPos",
        "2:tint",
    ]);
    assert.deepEqual(locations(emitNativeWgslProgram(program, "fragment")), [
        "1:worldPos",
        "2:tint",
    ]);
});

test("keeps a varying only the discarding fragment reads in all three stages", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uParams:vec4<f32>"],
            vertexSource: vertexSource(
                "    out.tint = vec4<f32>(input.uv, 0.0, 1.0);",
            ),
            fragmentSource: `${fragmentInput}
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    if (shaderUniforms.uParams.y > 0.001) {
        if (input.tint.a < 0.5) {
            discard;
        }
    }
    return vec4<f32>(input.uv, 0.0, 1.0);
}
`,
        }),
    );
    const noDiscard = specializeNoDiscardFragment(program);
    assert.ok(noDiscard);
    const noDiscardFragment = emitNativeWgslProgram(
        noDiscard.program,
        "fragment",
    );
    // The discard-free fragment no longer reads `tint`, and still declares
    // the row the shared vertex stage emits for the discarding one.
    assert.doesNotMatch(noDiscardFragment, /\bdiscard\b/);
    assert.doesNotMatch(noDiscardFragment, /input\.tint/);
    const rows = ["0:uv", "2:tint"];
    assert.deepEqual(locations(emitNativeWgslProgram(program, "vertex")), rows);
    assert.deepEqual(
        locations(emitNativeWgslProgram(program, "fragment")),
        rows,
    );
    assert.deepEqual(locations(noDiscardFragment), rows);
    // `worldPos` is read by neither fragment.
    assert.doesNotMatch(noDiscardFragment, /worldPos/);
});

test("reads a varying the vertex stage always writes one literal to as that literal", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            vertexSource:
                vertexSource(`    out.tint = vec4<f32>(1.0, 1.0, 1.0, 1.0);
    if (input.uv.x > 0.5) {
        out.tint = vec4<f32>(1.0, 1.0, 1.0, 1.0);
    }`),
            fragmentSource: `${fragmentInput}
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    return vec4<f32>(input.uv, input.worldPos.z, 1.0) * input.tint * input.tint.a;
}
`,
        }),
    );
    const vertex = emitNativeWgslProgram(program, "vertex");
    const fragment = emitNativeWgslProgram(program, "fragment");

    assert.deepEqual(locations(vertex), ["0:uv", "1:worldPos"]);
    assert.deepEqual(locations(fragment), ["0:uv", "1:worldPos"]);
    assert.doesNotMatch(fragment, /input\.tint/);
    assert.match(
        fragment,
        /\* vec4<f32>\(1\.0, 1\.0, 1\.0, 1\.0\)\) \* \(vec4<f32>\(1\.0, 1\.0, 1\.0, 1\.0\)\)\.a\)/,
    );
});

test("types a constant varying by its declaration, not by the literal's spelling", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) weight: f32,
};
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.weight = 1;
    return out;
}
`,
            fragmentSource: `
struct FragmentInput {
    @location(0) uv: vec2<f32>,
    @location(1) weight: f32,
};
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    let weight = input.weight;
    return vec4<f32>(input.uv * weight, 0.0, 1.0);
}
`,
        }),
    );
    const fragment = emitNativeWgslProgram(program, "fragment");
    assert.deepEqual(locations(fragment), ["0:uv"]);
    assert.match(fragment, /let weight = f32\(1\);/);
});

test("keeps a varying a branch writes a different value to", () => {
    const fragmentSource = `${fragmentInput}
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    return vec4<f32>(input.uv, input.worldPos.z, 1.0) * input.tint;
}
`;
    const rows = ["0:uv", "1:worldPos", "2:tint"];
    const bodies = [
        // Another literal on one branch.
        `    out.tint = vec4<f32>(1.0, 1.0, 1.0, 1.0);
    if (input.uv.x > 0.5) {
        out.tint = vec4<f32>(0.5, 0.5, 0.5, 1.0);
    }`,
        // Written on one branch only: the other leaves the zero value.
        `    if (input.uv.x > 0.5) {
        out.tint = vec4<f32>(1.0, 1.0, 1.0, 1.0);
    }`,
        // One component rewritten after the literal.
        `    out.tint = vec4<f32>(1.0, 1.0, 1.0, 1.0);
    out.tint.a = input.uv.y;`,
    ];
    for (const body of bodies) {
        const program = lowerWgslShaderProgram(
            makeProgram({ vertexSource: vertexSource(body), fragmentSource }),
        );
        const vertex = emitNativeWgslProgram(program, "vertex");
        const fragment = emitNativeWgslProgram(program, "fragment");
        assert.deepEqual(locations(vertex), rows);
        assert.deepEqual(locations(fragment), rows);
        assert.match(fragment, /input\.tint/);
    }
});

test("keeps a varying whose vertex stage returns before the literal is written", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: vertexSource(`    if (input.uv.x > 0.5) {
        return out;
    }
    out.tint = vec4<f32>(1.0, 1.0, 1.0, 1.0);`),
            fragmentSource: `${fragmentInput}
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    return vec4<f32>(input.uv, input.worldPos.z, 1.0) * input.tint;
}
`,
        }),
    );
    assert.deepEqual(locations(emitNativeWgslProgram(program, "fragment")), [
        "0:uv",
        "1:worldPos",
        "2:tint",
    ]);
});
