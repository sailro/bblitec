import assert from "node:assert/strict";
import test from "node:test";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import { emitNativeWgslProgram } from "../src/shader-wgsl-emitter.js";
import type { ShaderMaterialProgramSource } from "../src/shader-material-programs.js";

const sample = "textureSampleLevel(dataTex, dataTexSampler, coord, 0.0)";

type SamplerDeclarations = NonNullable<
    ShaderMaterialProgramSource["samplerDeclarations"]
>;

/** A vertex stage whose body reads `dataTex` at the local `coord`, after the `helpers` it calls. */
function vertexProgram(
    body: string,
    helpers: string,
    samplerDeclarations?: SamplerDeclarations,
): ShaderMaterialProgramSource {
    return {
        name: "test-shader",
        vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};
${helpers}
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
        uniforms: ["uMap:vec4<f32>"],
        ...(samplerDeclarations
            ? { samplerDeclarations }
            : { samplers: ["dataTex"] }),
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
    };
}

function emitVertex(
    body: string,
    helpers = "",
    samplerDeclarations?: SamplerDeclarations,
): string {
    return emitNativeWgslProgram(
        lowerWgslShaderProgram(
            vertexProgram(body, helpers, samplerDeclarations),
        ),
        "vertex",
    );
}

/** How many times the text evaluates the sample. */
function sampleCount(wgsl: string): number {
    return wgsl.split("textureSampleLevel(").length - 1;
}

/** The emitted entry point, without the helpers in front of it. */
function entryPoint(wgsl: string): string {
    return wgsl.slice(wgsl.indexOf("@vertex"));
}

/** Two helpers that read two channels of one texel, each through its own locals. */
const channelHelpers = `
fn heightAt(p: vec2<f32>) -> f32 {
    let m = shaderUniforms.uMap;
    let at = (p - m.xy) * m.z;
    return textureSampleLevel(dataTex, dataTexSampler, at, 0.0).r * m.w;
}
fn maskAt(p: vec2<f32>) -> f32 {
    let m = shaderUniforms.uMap;
    let spot = (p - m.xy) * m.z;
    return textureSampleLevel(dataTex, dataTexSampler, spot, 0.0).g;
}
`;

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

test("reuses one sample across declarations of one value", () => {
    const wgsl = emitVertex(`    let first = coord * 2.0 + vec2<f32>(0.5);
    offset.x = textureSampleLevel(dataTex, dataTexSampler, first, 0.0).x;
    let second = coord * 2.0 + vec2<f32>(0.5);
    offset.y = textureSampleLevel(dataTex, dataTexSampler, second, 0.0).y;`);
    assert.equal(sampleCount(wgsl), 1);
    assert.match(
        wgsl,
        /let _bbl_cse_0 = textureSampleLevel\(dataTex, dataTexSampler, first, 0\.0\);/,
    );
    assert.match(wgsl, /offset\)?\.y = \(_bbl_cse_0\)\.y;/);

    // The second declaration reads a coordinate the first did not.
    const moved = emitVertex(`    let first = coord * 2.0;
    offset.x = textureSampleLevel(dataTex, dataTexSampler, first, 0.0).x;
    coord = coord + vec2<f32>(0.5, 0.0);
    let second = coord * 2.0;
    offset.y = textureSampleLevel(dataTex, dataTexSampler, second, 0.0).y;`);
    assert.equal(sampleCount(moved), 2);
    assert.doesNotMatch(moved, /_bbl_cse_/);

    // A declaration keeps its value when what it read changes.
    const kept = emitVertex(`    let first = coord * 2.0;
    offset.x = textureSampleLevel(dataTex, dataTexSampler, first, 0.0).x;
    coord = coord + vec2<f32>(0.5, 0.0);
    offset.y = textureSampleLevel(dataTex, dataTexSampler, first, 0.0).y;`);
    assert.equal(sampleCount(kept), 1);

    // A declared type converts the value: it is part of what is compared.
    const typed = emitVertex(`    let first: vec2<f32> = coord * 2.0;
    offset.x = textureSampleLevel(dataTex, dataTexSampler, first, 0.0).x;
    let second = coord * 2.0;
    offset.y = textureSampleLevel(dataTex, dataTexSampler, second, 0.0).y;`);
    assert.equal(sampleCount(typed), 2);
});

test("inlines pure helpers that sample one texel and binds it once", () => {
    const wgsl = emitVertex(
        `    offset.x = heightAt(coord);
    offset.y = maskAt(coord);`,
        channelHelpers,
    );
    const entry = entryPoint(wgsl);
    assert.equal(sampleCount(entry), 1);
    assert.doesNotMatch(entry, /heightAt\(|maskAt\(/);
    // A parameter and the result keep the types the call converts to.
    assert.match(
        entry,
        /let _bbl_inl_0: vec2<f32> = coord;\n\s*let _bbl_inl_1 = shaderUniforms\.uMap;\n\s*let _bbl_inl_2 = \(\(_bbl_inl_0 - _bbl_inl_1\.xy\) \* _bbl_inl_1\.z\);\n\s*let _bbl_cse_0 = textureSampleLevel\(dataTex, dataTexSampler, _bbl_inl_2, 0\.0\);\n\s*let _bbl_inl_3: f32 = \(\(_bbl_cse_0\)\.r \* _bbl_inl_1\.w\);\n\s*\(?offset\)?\.x = _bbl_inl_3;/,
    );
    assert.match(
        entry,
        /let _bbl_inl_7: f32 = \(_bbl_cse_0\)\.g;\n\s*\(?offset\)?\.y = _bbl_inl_7;/,
    );
    // The helpers themselves stay as they were written.
    assert.equal(sampleCount(wgsl), 3);

    // A helper another pure helper calls is inlined with it.
    const nested = emitVertex(
        `    offset.x = heightAt(coord);
    offset.y = shoreAt(coord);`,
        `${channelHelpers}
fn shoreAt(p: vec2<f32>) -> f32 {
    let ripple = p.x * 0.5;
    return heightAt(p) + ripple;
}
`,
    );
    assert.equal(sampleCount(entryPoint(nested)), 1);
    assert.doesNotMatch(entryPoint(nested), /heightAt\(|shoreAt\(/);
});

test("keeps the call of a helper whose sample nothing shares", () => {
    // Different coordinates.
    const apart = emitVertex(
        `    offset.x = heightAt(coord);
    offset.y = maskAt(coord + vec2<f32>(1.0, 0.0));`,
        channelHelpers,
    );
    assert.doesNotMatch(apart, /_bbl_inl_|_bbl_cse_/);
    assert.match(entryPoint(apart), /heightAt\(coord\)/);

    // Only the calls that share a sample are inlined.
    const mixed = emitVertex(
        `    offset.x = heightAt(coord);
    offset.y = maskAt(coord);
    offset.z = maskAt(coord * 3.0);`,
        channelHelpers,
    );
    assert.equal(sampleCount(entryPoint(mixed)), 1);
    assert.match(entryPoint(mixed), /maskAt\(\(coord \* 3\.0\)\)/);

    // A call a short-circuit may skip is not evaluated in front of its statement.
    const skipped = emitVertex(
        `    offset.x = heightAt(coord);
    if (input.uv.x > 0.5 && maskAt(coord) > 0.0) {
        offset.y = 1.0;
    }`,
        channelHelpers,
    );
    assert.doesNotMatch(skipped, /_bbl_inl_|_bbl_cse_/);

    // The coordinate moved between the two calls.
    const moved = emitVertex(
        `    offset.x = heightAt(coord);
    coord = coord + vec2<f32>(0.5, 0.0);
    offset.y = maskAt(coord);`,
        channelHelpers,
    );
    assert.doesNotMatch(moved, /_bbl_inl_|_bbl_cse_/);
});

test("leaves helpers that are not pure as calls", () => {
    const calls = (helpers: string): void => {
        const wgsl = emitVertex(
            `    offset.x = firstAt(coord);
    offset.y = secondAt(coord);`,
            helpers,
        );
        assert.doesNotMatch(wgsl, /_bbl_inl_|_bbl_cse_/);
        assert.match(entryPoint(wgsl), /firstAt\(coord\)/);
        assert.match(entryPoint(wgsl), /secondAt\(coord\)/);
    };
    const secondAt = `
fn secondAt(p: vec2<f32>) -> f32 {
    return textureSampleLevel(dataTex, dataTexSampler, p, 0.0).g;
}
`;

    // A variable the helper assigns.
    calls(`
fn firstAt(p: vec2<f32>) -> f32 {
    var at = p;
    at = at * 1.0;
    return textureSampleLevel(dataTex, dataTexSampler, at, 0.0).r;
}
fn secondAt(p: vec2<f32>) -> f32 {
    var at = p;
    at = at * 1.0;
    return textureSampleLevel(dataTex, dataTexSampler, at, 0.0).g;
}
`);

    // A private variable the helper reads, which another call can write.
    calls(`
var<private> shift: vec2<f32>;
fn firstAt(p: vec2<f32>) -> f32 {
    return textureSampleLevel(dataTex, dataTexSampler, p + shift, 0.0).r;
}
fn secondAt(p: vec2<f32>) -> f32 {
    return textureSampleLevel(dataTex, dataTexSampler, p + shift, 0.0).g;
}
`);

    // A helper that calls itself.
    calls(`
fn firstAt(p: vec2<f32>) -> f32 {
    return textureSampleLevel(dataTex, dataTexSampler, p, 0.0).r + firstAt(p * 0.5);
}
${secondAt}`);

    // A helper that leaves early.
    calls(`
fn firstAt(p: vec2<f32>) -> f32 {
    if (p.x < 0.0) {
        return 0.0;
    }
    return textureSampleLevel(dataTex, dataTexSampler, p, 0.0).r;
}
${secondAt}`);
});

test("shares a sample between the bodies of one condition", () => {
    const wgsl = emitVertex(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
    }
    if (input.uv.y > 0.5) {
        return out;
    }
    if (wet) {
        offset.y = ${sample}.y;
    }
    if (wet) {
        offset.z = ${sample}.z;
    } else {
        offset.z = 1.0;
    }`);
    assert.equal(sampleCount(wgsl), 1);
    // Declared in front of the first body, assigned where the call was: an
    // invocation the condition does not hold for evaluates nothing.
    assert.match(
        wgsl,
        /var _bbl_cse_0: vec4<f32>;\n\s*if \(wet\) \{\n\s*_bbl_cse_0 = textureSampleLevel\(dataTex, dataTexSampler, coord, 0\.0\);\n\s*\(?offset\)?\.x = \(_bbl_cse_0\)\.x;\n\s*\}/,
    );
    assert.match(
        wgsl,
        /if \(wet\) \{\n\s*\(?offset\)?\.y = \(_bbl_cse_0\)\.y;\n\s*\}\n\s*if \(wet\) \{\n\s*\(?offset\)?\.z = \(_bbl_cse_0\)\.z;\n\s*\} else \{/,
    );
    assert.equal(wgsl.split("var _bbl_cse_").length - 1, 1);
    assert.doesNotMatch(wgsl, /let _bbl_cse_/);

    // The same texel through two helpers, inlined in each body.
    const helpers = emitVertex(
        `    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = heightAt(coord);
    }
    offset.y = offset.y + 1.0;
    if (wet) {
        offset.z = maskAt(coord);
    }`,
        channelHelpers,
    );
    const entry = entryPoint(helpers);
    assert.equal(sampleCount(entry), 1);
    assert.match(
        entry,
        /var _bbl_cse_0: vec4<f32>;\n\s*if \(wet\) \{\n(?:\s*let _bbl_inl_\d+[^\n]*\n)+\s*_bbl_cse_0 = textureSampleLevel\(dataTex, dataTexSampler, _bbl_inl_\d+, 0\.0\);/,
    );
    assert.match(
        entry,
        /if \(wet\) \{\n(?:\s*let _bbl_inl_\d+[^\n]*\n)+\s*let _bbl_inl_\d+: f32 = \(_bbl_cse_0\)\.g;/,
    );
    assert.doesNotMatch(entry, /heightAt\(|maskAt\(/);

    // Each body's own declaration of one value.
    const declared = emitVertex(`    let wet = input.uv.x > 0.5;
    if (wet) {
        let at = coord * 2.0;
        offset.x = textureSampleLevel(dataTex, dataTexSampler, at, 0.0).x;
    }
    if (wet) {
        let spot = coord * 2.0;
        offset.y = textureSampleLevel(dataTex, dataTexSampler, spot, 0.0).y;
    }`);
    assert.equal(sampleCount(declared), 1);
    assert.match(
        declared,
        /let spot = [^\n]*\n\s*\(?offset\)?\.y = \(_bbl_cse_0\)\.y;/,
    );

    // A depth texture's sample is one number.
    const level = "textureSampleLevel(dataTex, dataTexSampler, coord, 0)";
    const depth = emitVertex(
        `    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${level};
    }
    if (wet) {
        offset.y = ${level};
    }`,
        "",
        [
            {
                name: "dataTex",
                sampleType: "depth",
                viewDimension: "2d",
                comparison: false,
            },
        ],
    );
    assert.equal(sampleCount(depth), 1);
    assert.match(depth, /var _bbl_cse_0: f32;\n\s*if \(wet\) \{/);

    // A body still shares what it evaluates in front of the statement that
    // can leave it.
    const before = emitVertex(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
        if (offset.x > 0.5) {
            return out;
        }
    }
    if (wet) {
        offset.y = ${sample}.y;
    }`);
    assert.equal(sampleCount(before), 1);
    assert.match(before, /var _bbl_cse_0: vec4<f32>;/);
});

test("samples again under another condition, or one whose names changed", () => {
    const again = (body: string): void => {
        const wgsl = emitVertex(body);
        assert.equal(sampleCount(wgsl), 2);
        assert.doesNotMatch(wgsl, /_bbl_cse_/);
    };

    // Another condition, and a body that runs where the first did not.
    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
    }
    if (!wet) {
        offset.y = ${sample}.y;
    }`);
    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
    } else {
        offset.x = 1.0;
    }
    if (wet) {
        offset.y = ${sample}.y;
    }`);

    // A name of the condition assigned between the two bodies.
    again(`    var wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
    }
    wet = input.uv.y > 0.5;
    if (wet) {
        offset.y = ${sample}.y;
    }`);

    // A name of the condition the first body assigns.
    again(`    var wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
        wet = offset.x > 0.0;
    }
    if (wet) {
        offset.y = ${sample}.y;
    }`);
});

test("samples again under one condition after a coordinate changes", () => {
    const again = (body: string): void => {
        const wgsl = emitVertex(body);
        assert.equal(sampleCount(wgsl), 2);
        assert.doesNotMatch(wgsl, /_bbl_cse_/);
    };

    // Between the two bodies.
    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
    }
    coord = coord + vec2<f32>(0.5, 0.0);
    if (wet) {
        offset.y = ${sample}.y;
    }`);

    // In the first body, after its sample.
    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
        coord = coord * 2.0;
    }
    if (wet) {
        offset.y = ${sample}.y;
    }`);

    // In the second body, in front of its sample.
    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        offset.x = ${sample}.x;
    }
    if (wet) {
        coord = coord * 2.0;
        offset.y = ${sample}.y;
    }`);

    // A coordinate the first body declares is another one outside it.
    again(`    let wet = input.uv.x > 0.5;
    let at = coord;
    if (wet) {
        let at = coord * 2.0;
        offset.x = textureSampleLevel(dataTex, dataTexSampler, at, 0.0).x;
    }
    if (wet) {
        offset.y = textureSampleLevel(dataTex, dataTexSampler, at, 0.0).y;
    }`);
});

test("does not share a sample that follows a statement that can leave its body", () => {
    const again = (body: string): void => {
        const wgsl = emitVertex(body);
        assert.equal(sampleCount(wgsl), 2);
        assert.doesNotMatch(wgsl, /_bbl_cse_/);
    };

    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        if (input.uv.y > 0.5) {
            return out;
        }
        offset.x = ${sample}.x;
    }
    if (wet) {
        offset.y = ${sample}.y;
    }`);

    for (const leave of ["break", "continue"]) {
        again(`    let wet = input.uv.x > 0.5;
    for (var i = 0; i < 2; i++) {
        if (wet) {
            if (input.uv.y > f32(i)) {
                ${leave};
            }
            offset.x = offset.x + ${sample}.x;
        }
        if (wet) {
            offset.y = offset.y + ${sample}.y;
        }
    }`);
    }

    // A sample of a nested body is not one every run of the body evaluates.
    again(`    let wet = input.uv.x > 0.5;
    if (wet) {
        if (input.uv.y > 0.5) {
            offset.x = ${sample}.x;
        }
    }
    if (wet) {
        offset.y = ${sample}.y;
    }`);
});
