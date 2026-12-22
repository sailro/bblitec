import assert from "node:assert/strict";
import test from "node:test";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import { emitNativeWgslProgram } from "../src/shader-wgsl-emitter.js";
import type { ShaderMaterialProgramSource } from "../src/shader-material-programs.js";

const sample = "textureSampleLevel(dataTex, dataTexSampler, coord, 0.0)";

/** A vertex stage whose body reads `dataTex` at the local `coord`. */
function vertexProgram(body: string): ShaderMaterialProgramSource {
    return {
        name: "test-shader",
        vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    var coord = input.uv;
    var offset = vec3<f32>(0.0, 0.0, 0.0);
${body}
    out.position = vec4<f32>(input.position + offset, 1.0);
    out.uv = coord;
    return out;
}
`,
        fragmentSource: `
struct FragmentInput {
    @location(0) uv: vec2<f32>,
};
@fragment fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    return vec4<f32>(input.uv, 0.0, 1.0);
}
`,
        attributes: ["position", "uv"],
        uniforms: [],
        samplers: ["dataTex"],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
    };
}

function emitVertex(body: string): string {
    return emitNativeWgslProgram(
        lowerWgslShaderProgram(vertexProgram(body)),
        "vertex",
    );
}

/** How many times the stage evaluates the sample. */
function sampleCount(wgsl: string): number {
    return wgsl.split("textureSampleLevel(").length - 1;
}

test("binds identical samples of unchanged coordinates once", () => {
    const wgsl = emitVertex(`    let height = ${sample}.x;
    offset.y = height + ${sample}.y;
    if (height > 0.5) {
        offset.z = ${sample}.z;
    }`);
    assert.equal(sampleCount(wgsl), 1);
    assert.match(
        wgsl,
        /let _bbl_cse_0 = textureSampleLevel\(dataTex, dataTexSampler, coord, 0\.0\);\n\s*let height = \(_bbl_cse_0\)\.x;/,
    );
    assert.match(wgsl, /offset\.z = \(_bbl_cse_0\)\.z;/);
});

test("leaves a single sample and differing arguments alone", () => {
    const wgsl = emitVertex(`    offset.x = ${sample}.x;
    offset.y = textureSampleLevel(dataTex, dataTexSampler, coord, 1.0).y;`);
    assert.equal(sampleCount(wgsl), 2);
    assert.doesNotMatch(wgsl, /_bbl_cse_/);
});

test("samples again after a coordinate is reassigned", () => {
    const wgsl = emitVertex(`    offset.x = ${sample}.x;
    coord = coord + vec2<f32>(0.5, 0.0);
    offset.y = ${sample}.y;`);
    assert.equal(sampleCount(wgsl), 2);
    assert.doesNotMatch(wgsl, /_bbl_cse_/);

    // The same statement may read the old value and write the new one.
    const self = emitVertex(`    coord = ${sample}.xy + ${sample}.zw;
    offset.y = ${sample}.y;`);
    assert.equal(sampleCount(self), 2);
    assert.match(
        self,
        /let _bbl_cse_0 = textureSampleLevel\(dataTex, dataTexSampler, coord, 0\.0\);\n\s*coord = \(\(_bbl_cse_0\)\.xy \+ \(_bbl_cse_0\)\.zw\);\n\s*\(?offset\)?\.y = \(textureSampleLevel\(/,
    );
});

test("does not reuse a sample a branch may not have evaluated", () => {
    // Neither branch dominates the other, nor the statement after them.
    const branches = emitVertex(`    if (input.uv.x > 0.5) {
        offset.x = ${sample}.x;
    } else {
        offset.y = ${sample}.y;
    }
    offset.z = ${sample}.z;`);
    assert.equal(sampleCount(branches), 3);
    assert.doesNotMatch(branches, /_bbl_cse_/);

    // A short-circuit operand is not hoisted in front of its statement.
    const shortCircuit =
        emitVertex(`    if (input.uv.x > 0.5 && ${sample}.x > 0.0) {
        offset.x = 1.0;
    }
    offset.z = ${sample}.z;`);
    assert.equal(sampleCount(shortCircuit), 2);
    assert.doesNotMatch(shortCircuit, /_bbl_cse_/);
});

test("reuses a binding inside the bodies it dominates until one changes a coordinate", () => {
    const wgsl = emitVertex(`    offset.x = ${sample}.x;
    for (var i = 0; i < 2; i++) {
        offset.y = offset.y + ${sample}.y;
    }
    if (input.uv.y > 0.5) {
        coord = coord * 2.0;
        offset.z = ${sample}.z;
    }
    offset.z = offset.z + ${sample}.w;`);
    // The first statement and the loop share one binding; the branch that
    // moves the coordinate, and what follows it, sample again.
    assert.equal(sampleCount(wgsl), 3);
    assert.match(wgsl, /offset\.y = \(\(?offset\)?\.y \+ \(_bbl_cse_0\)\.y\);/);
    assert.doesNotMatch(wgsl, /_bbl_cse_1/);

    // A loop that changes the coordinate samples on every iteration.
    const loop = emitVertex(`    offset.x = ${sample}.x;
    for (var i = 0; i < 2; i++) {
        offset.y = offset.y + ${sample}.y;
        coord = coord * 2.0;
    }`);
    assert.equal(sampleCount(loop), 2);
    assert.doesNotMatch(loop, /_bbl_cse_/);
});

test("does not reuse a sample across a shadowing declaration", () => {
    const wgsl = emitVertex(`    offset.x = ${sample}.x;
    {
        let coord = vec2<f32>(0.25, 0.25);
        offset.y = ${sample}.y;
    }`);
    assert.equal(sampleCount(wgsl), 2);
    assert.doesNotMatch(wgsl, /_bbl_cse_/);
});
