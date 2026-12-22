import assert from "node:assert/strict";
import test from "node:test";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import {
    emitNativeWgslProgram,
    fragmentDiscards,
    specializeNoDiscardFragment,
} from "../src/shader-wgsl-emitter.js";
import type { ShaderMaterialProgramSource } from "../src/shader-material-programs.js";

const vertexSource = `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
    return out;
}
`;

const fragmentInput = `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
`;

type SamplerDeclarations = NonNullable<
    ShaderMaterialProgramSource["samplerDeclarations"]
>;

/** A program whose fragment stage is `declarations` and an entry point of `body`. */
function program(
    body: string,
    declarations = "",
    result = "@location(0) vec4<f32>",
    samplerDeclarations?: SamplerDeclarations,
): ShaderMaterialProgramSource {
    return {
        name: "test-shader",
        vertexSource,
        fragmentSource: `${fragmentInput}${declarations}
@fragment fn mainFragment(input: VertexOutput) -> ${result} {
${body}
}
`,
        attributes: ["position", "uv"],
        uniforms: ["uCut:f32", "uOffset:vec2<f32>"],
        ...(samplerDeclarations
            ? { samplerDeclarations }
            : { samplers: ["albedoTex"] }),
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
    };
}

function emitFragment(
    body: string,
    declarations = "",
    result?: string,
    samplerDeclarations?: SamplerDeclarations,
): string {
    return emitNativeWgslProgram(
        lowerWgslShaderProgram(
            program(body, declarations, result, samplerDeclarations),
        ),
        "fragment",
    );
}

/** The emitted entry point, without the helpers in front of it. */
function entryPoint(wgsl: string): string {
    return wgsl.slice(wgsl.indexOf("@fragment"));
}

function count(wgsl: string, text: string): number {
    return wgsl.split(text).length - 1;
}

const exit = /discard;\n\s*return vec4<f32>\(\);/g;

test("returns the zero value after a discard no implicit derivative follows", () => {
    // An explicit level takes no derivative.
    const conditional =
        emitFragment(`    if (input.uv.x < shaderUniforms.uCut) {
        discard;
    }
    return textureSampleLevel(albedoTex, albedoTexSampler, input.uv, 0.0);`);
    assert.equal(conditional.match(exit)?.length, 1);
    assert.match(conditional, /return textureSampleLevel\(/);

    // Nothing of a list runs after the `return`.
    const unconditional =
        emitFragment(`    let shade = input.uv.x * shaderUniforms.uCut;
    discard;
    return vec4<f32>(shade);`);
    assert.match(
        unconditional,
        /let shade = [^\n]*\n\s*discard;\n\s*return vec4<f32>\(\);\n}/,
    );

    const structure = emitFragment(
        `    var out: FragmentOutput;
    if (input.uv.x < shaderUniforms.uCut) {
        discard;
    }
    out.color = vec4<f32>(input.uv, 0.0, 1.0);
    return out;`,
        `struct FragmentOutput {
    @location(0) color: vec4<f32>,
};`,
        "FragmentOutput",
    );
    assert.match(structure, /discard;\n\s*return FragmentOutput\(\);/);
    assert.match(structure, /return out;/);
});

test("returns after a discard that follows the last implicit derivative", () => {
    // The sample is evaluated before the `discard`, not after it.
    const wgsl =
        emitFragment(`    let texel = textureSample(albedoTex, albedoTexSampler, input.uv);
    if (texel.a < shaderUniforms.uCut) {
        discard;
    }
    return texel;`);
    assert.equal(wgsl.match(exit)?.length, 1);
    assert.match(wgsl, /textureSample\(albedoTex, albedoTexSampler, /);
    assert.doesNotMatch(wgsl, /textureSampleGrad|dpdx|dpdy/);
});

test("a helper that returns nothing tells the entry point it discarded", () => {
    const wgsl = emitFragment(
        `    fade(input.worldPos);
    return vec4<f32>(input.uv, 0.0, 1.0);`,
        `fn fade(pos: vec3<f32>) {
    if (shaderUniforms.uCut <= 0.5) {
        return;
    }
    if (pos.x < 0.0) {
        discard;
    }
}`,
    );
    assert.match(
        wgsl,
        /fn fade\(pos: vec3<f32>\) -> bool \{\n\s*if \([^\n]*\) \{\n\s*return false;\n\s*\}\n\s*if \([^\n]*\) \{\n\s*discard;\n\s*return true;\n\s*\}\n\s*return false;\n\}/,
    );
    assert.match(
        entryPoint(wgsl),
        /if \(fade\(input\.worldPos\)\) \{\n\s*return vec4<f32>\(\);\n\s*\}/,
    );

    // A helper another helper calls keeps its callers as they are.
    const nested = emitFragment(
        `    outer();
    return vec4<f32>(input.uv, 0.0, 1.0);`,
        `fn outer() {
    inner();
}
fn inner() {
    if (shaderUniforms.uCut > 0.5) {
        discard;
    }
}`,
    );
    assert.match(nested, /fn inner\(\) \{/);
    assert.match(nested, /fn outer\(\) \{/);
    assert.doesNotMatch(nested, /-> bool|return true|return vec4<f32>\(\)/);

    // An implicit derivative after one call keeps the helper for every call.
    const blocked = emitFragment(
        `    fade(input.worldPos);
    let width = fwidth(input.uv.x);
    fade(input.worldPos * width);
    return vec4<f32>(width);`,
        `fn fade(pos: vec3<f32>) {
    if (pos.x < 0.0) {
        discard;
    }
}`,
    );
    assert.match(blocked, /fn fade\(pos: vec3<f32>\) \{/);
    assert.equal(count(entryPoint(blocked), "fade("), 2);
    assert.doesNotMatch(blocked, /-> bool|return true|return vec4<f32>\(\)/);
});

test("gives a later sample the gradient of coordinates fixed before the first discard", () => {
    const wgsl = emitFragment(`    if (input.worldPos.x < 0.0) {
        discard;
    }
    let texel = textureSample(albedoTex, albedoTexSampler, input.uv);
    if (texel.a < shaderUniforms.uCut) {
        discard;
    }
    return texel;`);
    // The derivatives are taken where every invocation of the quad still runs.
    assert.match(
        entryPoint(wgsl),
        /\{\n\s*let _bbl_grad_0: vec2<f32> = input\.uv;\n\s*let _bbl_grad_0x = dpdx\(_bbl_grad_0\);\n\s*let _bbl_grad_0y = dpdy\(_bbl_grad_0\);\n\s*if \(/,
    );
    assert.match(
        wgsl,
        /let texel = textureSampleGrad\(albedoTex, albedoTexSampler, _bbl_grad_0, _bbl_grad_0x, _bbl_grad_0y\);/,
    );
    assert.doesNotMatch(wgsl, /textureSample\(/);
    assert.equal(wgsl.match(exit)?.length, 2);

    // A `let` in front of the first discard is one value from there on, and
    // equal coordinates share one gradient.
    const shared =
        emitFragment(`    let shifted = input.uv + shaderUniforms.uOffset;
    if (input.worldPos.x < 0.0) {
        discard;
    }
    var color = textureSample(albedoTex, albedoTexSampler, shifted * 2.0);
    if (shaderUniforms.uCut > 0.5) {
        color = color * textureSample(albedoTex, albedoTexSampler, shifted * 2.0).a;
    }
    return color;`);
    assert.match(
        entryPoint(shared),
        /let shifted = [^\n]*\n\s*let _bbl_grad_0: vec2<f32> = \(shifted \* 2\.0\);\n\s*let _bbl_grad_0x = dpdx\(_bbl_grad_0\);\n\s*let _bbl_grad_0y = dpdy\(_bbl_grad_0\);\n\s*if \(/,
    );
    assert.equal(
        count(
            shared,
            "textureSampleGrad(albedoTex, albedoTexSampler, _bbl_grad_0, _bbl_grad_0x, _bbl_grad_0y)",
        ),
        2,
    );
    assert.doesNotMatch(shared, /textureSample\(|_bbl_grad_1/);
    assert.equal(shared.match(exit)?.length, 1);
});

test("states the gradient's type and avoids a storage buffer's name", () => {
    const body = `    if (input.worldPos.x < 0.0) {
        discard;
    }
    return textureSample(albedoTex, albedoTexSampler, vec2(0, 1));`;
    // Abstract integers alone would make the coordinates `vec2<i32>`.
    assert.match(
        emitFragment(body),
        /let _bbl_grad_0: vec2<f32> = vec2\(0, 1\);\n\s*let _bbl_grad_0x = dpdx\(_bbl_grad_0\);/,
    );

    const reserved = emitNativeWgslProgram(
        lowerWgslShaderProgram({
            ...program(body),
            storageBuffers: [{ name: "_bbl_grad_0", type: "array<vec4<f32>>" }],
        }),
        "fragment",
    );
    assert.match(
        reserved,
        /textureSampleGrad\(albedoTex, albedoTexSampler, _bbl_grad__0, _bbl_grad__0x, _bbl_grad__0y\)/,
    );
});

test("does not count a discard that never runs", () => {
    const stubs = `const CUT_OUT = false;
fn fade(pos: vec3<f32>) {
    if (0.0 > 0.5) {
        discard;
    }
}
fn culled(p: vec2<f32>) -> bool {
    if (CUT_OUT) {
        return !true;
    }
    return false;
}`;
    const wgsl = emitFragment(
        `    if (false) {
        discard;
    }
    fade(input.worldPos);
    if (culled(input.uv) || CUT_OUT) {
        discard;
    }
    let texel = textureSample(albedoTex, albedoTexSampler, input.uv);
    if (texel.a < 0.5) {
        discard;
    }
    return texel;`,
        stubs,
    );
    // The sample in front of the first discard that can run keeps the
    // derivatives of its quad; only that discard returns.
    assert.match(
        wgsl,
        /let texel = textureSample\(albedoTex, albedoTexSampler, input\.uv\);/,
    );
    assert.doesNotMatch(wgsl, /textureSampleGrad|_bbl_grad_|dpdx|dpdy/);
    assert.equal(count(wgsl, "discard;"), 4);
    assert.equal(wgsl.match(exit)?.length, 1);
    assert.match(
        entryPoint(wgsl),
        /if \(\(?texel\.a < 0\.5\)?\) \{\n\s*discard;\n\s*return vec4<f32>\(\);\n\s*\}/,
    );
    assert.match(entryPoint(wgsl), /if \(false\) \{\n\s*discard;\n\s*\}/);
    assert.match(wgsl, /fn fade\(pos: vec3<f32>\) \{/);
    assert.match(entryPoint(wgsl), /\n\s*fade\(input\.worldPos\);/);

    // The gradient of a later sample is taken in front of that discard.
    const later = emitFragment(
        `    if (culled(input.uv)) {
        discard;
    }
    let texel = textureSample(albedoTex, albedoTexSampler, input.uv);
    if (texel.a < shaderUniforms.uCut) {
        discard;
    }
    return texel * textureSample(albedoTex, albedoTexSampler, input.uv + shaderUniforms.uOffset);`,
        stubs,
    );
    assert.match(
        entryPoint(later),
        /let texel = textureSample\(albedoTex, albedoTexSampler, input\.uv\);\n\s*let _bbl_grad_0: vec2<f32> = \(input\.uv \+ shaderUniforms\.uOffset\);\n\s*let _bbl_grad_0x = dpdx\(_bbl_grad_0\);\n\s*let _bbl_grad_0y = dpdy\(_bbl_grad_0\);\n\s*if \(/,
    );
    assert.equal(count(later, "textureSampleGrad("), 1);
    assert.equal(later.match(exit)?.length, 1);

    // Only such discards: the fragment stays as it is.
    const none = emitFragment(
        `    if (culled(input.uv)) {
        discard;
    }
    fade(input.worldPos);
    return textureSample(albedoTex, albedoTexSampler, input.uv);`,
        stubs,
    );
    assert.doesNotMatch(none, /textureSampleGrad|_bbl_grad_|vec4<f32>\(\)/);
});

test("counts a discard under a condition that can hold", () => {
    const first = (body: string, declarations: string): void => {
        const wgsl = emitFragment(
            `${body}
    let texel = textureSample(albedoTex, albedoTexSampler, input.uv);
    if (texel.a < 0.5) {
        discard;
    }
    return texel;`,
            declarations,
        );
        assert.match(wgsl, /let texel = textureSampleGrad\(/);
        assert.equal(wgsl.match(exit)?.length, 2);
    };

    // A local name hides the module constant.
    first(
        `    let CUT_OUT = input.uv.x < 0.0;
    if (CUT_OUT) {
        discard;
    }`,
        "const CUT_OUT = false;",
    );

    // A helper that returns two values.
    first(
        `    if (culled(input.uv)) {
        discard;
    }`,
        `fn culled(p: vec2<f32>) -> bool {
    if (p.x < 0.0) {
        return true;
    }
    return false;
}`,
    );

    // The other branch of a condition that never holds.
    first(
        `    if (1.0 < 0.5) {
        return vec4<f32>(1.0);
    } else {
        discard;
    }`,
        "",
    );
});

test("gives the gradient only to the textures that take one", () => {
    const body = (sample: string): string => `    if (input.worldPos.x < 0.0) {
        discard;
    }
    return vec4<f32>(${sample});`;
    const declarations: SamplerDeclarations = [
        {
            name: "layersTex",
            sampleType: "float",
            viewDimension: "2d-array",
            comparison: false,
        },
        {
            name: "depthTex",
            sampleType: "depth",
            viewDimension: "2d",
            comparison: false,
        },
    ];

    // An array texture keeps its layer in front of the gradient.
    const layered = emitFragment(
        body("textureSample(layersTex, layersTexSampler, input.uv, 1).a"),
        "",
        undefined,
        declarations,
    );
    assert.match(
        layered,
        /textureSampleGrad\(layersTex, layersTexSampler, _bbl_grad_0, 1, _bbl_grad_0x, _bbl_grad_0y\)/,
    );
    assert.equal(layered.match(exit)?.length, 1);

    // An offset, and a depth texture, have no such form here.
    for (const sample of [
        "textureSample(layersTex, layersTexSampler, input.uv, 1, vec2<i32>(1, 0)).a",
        "textureSample(depthTex, depthTexSampler, input.uv)",
    ]) {
        const kept = emitFragment(body(sample), "", undefined, declarations);
        assert.doesNotMatch(kept, /textureSampleGrad|_bbl_grad_/);
        assert.doesNotMatch(kept, /return vec4<f32>\(\)/);
    }
});

test("keeps the rest of the entry point when an implicit derivative needs it", () => {
    const untouched = (body: string, declarations = ""): string => {
        const wgsl = emitFragment(body, declarations);
        assert.doesNotMatch(wgsl, /textureSampleGrad|_bbl_grad_/);
        assert.doesNotMatch(wgsl, /return vec4<f32>\(\)/);
        return wgsl;
    };

    // Coordinates declared after the first discard.
    untouched(`    if (input.worldPos.x < 0.0) {
        discard;
    }
    let moved = input.uv * 2.0;
    return textureSample(albedoTex, albedoTexSampler, moved);`);

    // Coordinates a later statement changes.
    untouched(`    var coord = input.uv;
    if (input.worldPos.x < 0.0) {
        discard;
    }
    coord = coord * 2.0;
    return textureSample(albedoTex, albedoTexSampler, coord);`);

    // Coordinates one branch declares.
    untouched(`    if (input.worldPos.x < 0.0) {
        discard;
    }
    var color = vec4<f32>(1.0);
    if (input.uv.x > 0.5) {
        let near = input.uv * 0.5;
        color = textureSample(albedoTex, albedoTexSampler, near);
    }
    return color;`);

    // A derivative no explicit gradient replaces.
    for (const derivative of [
        "fwidth(input.uv.x)",
        "dpdx(input.uv.x)",
        "dpdyFine(input.uv.y)",
        "textureSampleBias(albedoTex, albedoTexSampler, input.uv, 1.0).a",
    ]) {
        const wgsl = untouched(`    if (input.worldPos.x < 0.0) {
        discard;
    }
    let width = ${derivative};
    return vec4<f32>(width);`);
        assert.match(
            wgsl,
            new RegExp(`let width = \\(?${derivative.split("(")[0]}\\(`),
        );
    }

    // A derivative a helper takes, however deep.
    untouched(
        `    if (input.worldPos.x < 0.0) {
        discard;
    }
    return vec4<f32>(edge(input.uv));`,
        `fn width(p: vec2<f32>) -> f32 {
    return fwidth(p.x);
}
fn edge(p: vec2<f32>) -> f32 {
    return width(p) * 2.0;
}`,
    );

    // A derivative the next iteration of a loop takes.
    untouched(`    var total = 0.0;
    for (var i = 0; i < 2; i++) {
        let width = fwidth(input.uv.x * f32(i));
        if (width > shaderUniforms.uCut) {
            discard;
        }
        total = total + width;
    }
    return vec4<f32>(total);`);
});

test("returns only after the discards nothing blocked follows", () => {
    const wgsl = emitFragment(`    if (input.worldPos.x < 0.0) {
        discard;
    }
    let width = fwidth(input.uv.x);
    if (width > shaderUniforms.uCut) {
        discard;
    }
    return vec4<f32>(width);`);
    assert.equal(count(wgsl, "discard;"), 2);
    assert.equal(wgsl.match(exit)?.length, 1);
    assert.match(
        wgsl,
        /discard;\n\s*\}\n\s*let width = fwidth\([^\n]*\n\s*if \([^\n]*\) \{\n\s*discard;\n\s*return vec4<f32>\(\);/,
    );
});

test("leaves the discard-free specialization as it is", () => {
    const source = program(`    if (shaderUniforms.uCut > 0.001) {
        if (input.uv.x < 0.5) {
            discard;
        }
    }
    return vec4<f32>(input.uv, 0.0, 1.0);`);
    const guards = [{ byteOffset: 0, op: "gt", clause: 0, value: 0.001 }];

    const lowered = lowerWgslShaderProgram(source);
    const before = specializeNoDiscardFragment(lowered);
    assert.ok(before);
    assert.deepEqual(before.guards, guards);

    // Emitting the discarding fragment changes neither the program nor what
    // the specialization proves from it.
    const discarding = emitNativeWgslProgram(lowered, "fragment");
    assert.equal(discarding.match(exit)?.length, 1);
    assert.equal(fragmentDiscards(lowered.fragment), true);
    const after = specializeNoDiscardFragment(lowered);
    assert.ok(after);
    assert.deepEqual(after.guards, guards);

    const specialized = emitNativeWgslProgram(after.program, "fragment");
    assert.equal(
        specialized,
        emitNativeWgslProgram(before.program, "fragment"),
    );
    assert.doesNotMatch(specialized, /\bdiscard\b|vec4<f32>\(\)/);
    assert.match(specialized, /return vec4<f32>\(input\.uv, 0\.0, 1\.0\);/);
});
