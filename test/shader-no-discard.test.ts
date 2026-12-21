import assert from "node:assert/strict";
import test from "node:test";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import {
    emitNativeWgslProgram,
    fragmentDiscards,
    specializeNoDiscardFragment,
    type NoDiscardGuard,
} from "../src/shader-wgsl-emitter.js";
import type { ShaderMaterialProgramSource } from "../src/shader-material-programs.js";

const simpleVertexSource = `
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

function makeProgram(options: {
    fragmentSource: string;
    uniforms?: string[];
    samplers?: string[];
    storageBuffers?: Array<{ name: string; type: string }>;
    defines?: Array<{ name: string; value: boolean | number }>;
}): ShaderMaterialProgramSource {
    return {
        name: "test-shader",
        vertexSource: simpleVertexSource,
        fragmentSource: options.fragmentSource,
        attributes: ["position", "uv"],
        uniforms: options.uniforms ?? [],
        ...(options.samplers ? { samplers: options.samplers } : {}),
        ...(options.storageBuffers
            ? { storageBuffers: options.storageBuffers }
            : {}),
        ...(options.defines ? { defines: options.defines } : {}),
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
    };
}

/** Exact TypeScript mirror of C++ `can_use_no_discard_variant` for bounds/NaN/clause verification. */
function evaluateNoDiscardGuards(
    guards: readonly NoDiscardGuard[],
    uniformBytes: Uint8Array,
): boolean {
    if (guards.length === 0) return true;
    const view = new DataView(
        uniformBytes.buffer,
        uniformBytes.byteOffset,
        uniformBytes.byteLength,
    );
    let clauseMask = 0;
    let deadMask = 0;
    for (const g of guards) {
        if (g.clause < 0 || g.clause >= 4) return false;
        const bit = 1 << g.clause;
        clauseMask |= bit;
        if ((deadMask & bit) !== 0) continue;
        if (g.byteOffset + 4 > uniformBytes.byteLength) continue;
        const v = view.getFloat32(g.byteOffset, true);
        if (Number.isNaN(v)) continue;
        const target = Math.fround(g.value);
        let mayDiscard = true;
        switch (g.op) {
            case "gt":
                mayDiscard = v > target;
                break;
            case "ge":
                mayDiscard = v >= target;
                break;
            case "lt":
                mayDiscard = v < target;
                break;
            case "le":
                mayDiscard = v <= target;
                break;
            case "ne":
                mayDiscard = v !== target;
                break;
            case "eq":
                mayDiscard = v === target;
                break;
        }
        if (!mayDiscard) deadMask |= bit;
    }
    return clauseMask !== 0 && deadMask === clauseMask;
}

function packFloats(values: readonly number[]): Uint8Array {
    const buffer = new ArrayBuffer(values.length * 4);
    const view = new DataView(buffer);
    values.forEach((v, i) => view.setFloat32(i * 4, v, true));
    return new Uint8Array(buffer);
}

test("specializes direct uniform-guarded discard and strips dead branch", () => {
    const lowered = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uTint:vec4<f32>", "uParams:vec4<f32>"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (shaderUniforms.uParams.y > 0.001) {
        if (input.uv.x < 0.5) {
            discard;
        }
    }
    return shaderUniforms.uTint;
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(lowered);
    assert.ok(specialized);
    assert.equal(fragmentDiscards(specialized.program.fragment), false);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 20, op: "gt", clause: 0, value: 0.001 },
    ]);

    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.match(wgsl, /shaderUniforms\.uTint/);
});

test("specializes early-out uniform-guarded bool helper and prunes dead helper & storage access", () => {
    const lowered = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uParams:vec4<f32>"],
            storageBuffers: [{ name: "uRecords", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn shouldCutout(pos: vec3<f32>) -> bool {
    let strength = shaderUniforms.uParams.x;
    if (strength <= 0.001) {
        return false;
    }
    let rec = uRecords[0u];
    return dot(pos, rec.xyz) > rec.w;
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (shouldCutout(input.worldPos)) {
        discard;
    }
    return vec4<f32>(1.0, 1.0, 1.0, 1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(lowered);
    assert.ok(specialized);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: 0.001 },
    ]);

    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bshouldCutout\b/);
    assert.doesNotMatch(wgsl, /uRecords\[/);
});

test("specializes constant-false helper with zero runtime guards", () => {
    const lowered = lowerWgslShaderProgram(
        makeProgram({
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn disabledCheck(pos: vec3<f32>) -> bool {
    return false;
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (disabledCheck(input.worldPos)) {
        discard;
    }
    return vec4<f32>(0.5, 0.5, 0.5, 1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(lowered);
    assert.ok(specialized);
    assert.deepEqual(specialized.guards, []);
    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bdisabledCheck\b/);
});

test("specializes void helper with early-out uniform guard and u32 zero check", () => {
    const lowered = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uMeta:vec4<f32>"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn maybeDiscard(uv: vec2<f32>) {
    let count = u32(shaderUniforms.uMeta.w);
    if (count == 0u) {
        return;
    }
    if (uv.x > 0.5) {
        discard;
    }
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    maybeDiscard(input.uv);
    return vec4<f32>(1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(lowered);
    assert.ok(specialized);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 12, op: "ne", clause: 0, value: 0 },
    ]);
    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bmaybeDiscard\b/);
});

test("handles conjunctive guards in one clause and separate discard sites across clauses", () => {
    const lowered = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uControls:vec4<f32>"],
            defines: [{ name: "THRESHOLD", value: 0.001 }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let c = shaderUniforms.uControls;
    if (c.x > 0.0 && c.y > THRESHOLD) {
        discard;
    }
    if (c.z > 0.5) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(lowered, [
        { name: "THRESHOLD", value: 0.001 },
    ]);
    assert.ok(specialized);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: 0 },
        { byteOffset: 4, op: "gt", clause: 0, value: 0.001 },
        { byteOffset: 8, op: "gt", clause: 1, value: 0.5 },
    ]);

    // Clause 0 dead because c.y == 0 (even though c.x == 5.0!), clause 1 dead because c.z == 0.
    assert.equal(
        evaluateNoDiscardGuards(specialized.guards, packFloats([5.0, 0.0, 0.0, 0.0])),
        true,
    );
    // Clause 0 active when BOTH c.x > 0 and c.y > 0.001 -> must NOT use no_discard.
    assert.equal(
        evaluateNoDiscardGuards(specialized.guards, packFloats([5.0, 0.5, 0.0, 0.0])),
        false,
    );
    // Clause 1 active when c.z > 0.5 -> must NOT use no_discard.
    assert.equal(
        evaluateNoDiscardGuards(specialized.guards, packFloats([0.0, 0.0, 1.0, 0.0])),
        false,
    );
});

test("refuses unguarded texture-alpha, varying, frag_depth, and mixed discards", () => {
    const textureCutout = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uCutoff:f32"],
            samplers: ["albedoTex"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let c = textureSample(albedoTex, albedoTexSampler, input.uv);
    if (c.a < shaderUniforms.uCutoff) {
        discard;
    }
    return c;
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(textureCutout), undefined);

    const varyingCutout = lowerWgslShaderProgram(
        makeProgram({
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (distance(input.uv, vec2<f32>(0.5, 0.5)) < 0.2) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(varyingCutout), undefined);

    const fragDepthWriter = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uGate:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
struct FragOut {
    @location(0) color: vec4<f32>,
    @builtin(frag_depth) depth: f32,
};
@fragment fn mainFragment(input: VertexOutput) -> FragOut {
    if (shaderUniforms.uGate > 0.5) {
        discard;
    }
    var out: FragOut;
    out.color = vec4<f32>(1.0);
    out.depth = 0.5;
    return out;
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(fragDepthWriter), undefined);

    const mixedDiscard = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uGate:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (shaderUniforms.uGate > 0.5) {
        discard;
    }
    if (input.uv.x < 0.1) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(mixedDiscard), undefined);
});

test("guard evaluation conservatively rejects NaN and out-of-bounds uniform slices", () => {
    const guards: readonly NoDiscardGuard[] = [
        { byteOffset: 12, op: "gt", clause: 0, value: 0.001 },
    ];
    // Out of bounds (only 8 bytes available, guard reads bytes 12..16).
    assert.equal(evaluateNoDiscardGuards(guards, packFloats([0.0, 0.0])), false);
    // NaN in guarded lane must conservatively fall back to regular shader.
    assert.equal(
        evaluateNoDiscardGuards(guards, packFloats([0.0, 0.0, 0.0, Number.NaN])),
        false,
    );
    // Exact boundary: 0.001 is NOT > 0.001 -> discard is dead.
    assert.equal(
        evaluateNoDiscardGuards(guards, packFloats([0.0, 0.0, 0.0, 0.001])),
        true,
    );
    // Above threshold -> discard may execute.
    assert.equal(
        evaluateNoDiscardGuards(guards, packFloats([0.0, 0.0, 0.0, 0.01])),
        false,
    );
});

test("topologically sorts fragment helpers so forward calls preserve discard and side effects", () => {
    const forwardUnguarded = lowerWgslShaderProgram(
        makeProgram({
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn a() {
    b();
}
fn b() {
    discard;
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    a();
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(forwardUnguarded), undefined);

    const forwardGuarded = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uGate:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn a() {
    b();
}
fn b() {
    if (shaderUniforms.uGate > 0.5) {
        discard;
    }
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    a();
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specialized = specializeNoDiscardFragment(forwardGuarded);
    assert.ok(specialized);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: 0.5 },
    ]);
    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);

    const forwardSideEffect = lowerWgslShaderProgram(
        makeProgram({
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
var<private> gScale: f32 = 0.0;
fn a() -> bool {
    b();
    return false;
}
fn b() {
    gScale = 1.0;
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (a()) {
        discard;
    }
    return vec4<f32>(gScale, gScale, gScale, 1.0);
}
`,
        }),
    );
    const specializedSideEffect = specializeNoDiscardFragment(forwardSideEffect);
    assert.ok(specializedSideEffect);
    const sideEffectWgsl = emitNativeWgslProgram(
        specializedSideEffect.program,
        "fragment",
    );
    assert.doesNotMatch(sideEffectWgsl, /\bdiscard\b/);
    assert.match(sideEffectWgsl, /\ba\(\)/);
    assert.match(sideEffectWgsl, /gScale = 1\.0/);
});

test("refuses integer division constant-folding so truncating WGSL division never drops discard", () => {
    for (const condition of [
        "(1 / 2) == 0",
        "(1i / 2i) == 0i",
        "(1u / 2u) == 0u",
    ]) {
        const lowered = lowerWgslShaderProgram(
            makeProgram({
                fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (${condition}) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
            }),
        );
        assert.equal(
            specializeNoDiscardFragment(lowered),
            undefined,
            `expected ${condition} discard to be refused`,
        );
    }
});

test("specializes direct clamp/saturate uniform comparisons against fract() in [0, 1]", () => {
    const directClampLt = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uOpacity:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 1.0) < fract(sin(dot(floor(input.position.xy), vec2<f32>(12.9898, 78.233))) * 43758.5453)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedLt = specializeNoDiscardFragment(directClampLt);
    assert.ok(specializedLt);
    assert.deepEqual(specializedLt.guards, [
        { byteOffset: 0, op: "lt", clause: 0, value: 1 },
    ]);
    assert.equal(
        evaluateNoDiscardGuards(specializedLt.guards, packFloats([1.0])),
        true,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedLt.guards, packFloats([1.5])),
        true,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedLt.guards, packFloats([0.999])),
        false,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedLt.guards, packFloats([Number.NaN])),
        false,
    );
    assert.doesNotMatch(
        emitNativeWgslProgram(specializedLt.program, "fragment"),
        /\bdiscard\b/,
    );

    const reversedSaturateGt = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uFade:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (fract(input.uv.x * 13.7) > saturate(shaderUniforms.uFade)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedRev = specializeNoDiscardFragment(reversedSaturateGt);
    assert.ok(specializedRev);
    assert.deepEqual(specializedRev.guards, [
        { byteOffset: 0, op: "lt", clause: 0, value: 1 },
    ]);

    const directClampGt = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uDissolve:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uDissolve, 0.0, 1.0) > fract(input.uv.x * 7.3)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedGt = specializeNoDiscardFragment(directClampGt);
    assert.ok(specializedGt);
    assert.deepEqual(specializedGt.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: 0 },
    ]);
    assert.equal(
        evaluateNoDiscardGuards(specializedGt.guards, packFloats([0.0])),
        true,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedGt.guards, packFloats([-0.25])),
        true,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedGt.guards, packFloats([0.001])),
        false,
    );
});

test("specializes indirect [0, 1]-range helper with scalar-uniform helper parameter substitution", () => {
    const indirectBoolChain = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uTint:vec4<f32>", "uOpacity:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn h(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(12.9898, 78.233))) * 43758.5453);
}
fn f(screenXY: vec2<f32>, opacityIn: f32) -> bool {
    let opacity = clamp(opacityIn, 0.0, 1.0);
    return (opacity < h(floor(screenXY)));
}
fn g(screenXY: vec2<f32>) -> bool {
    return f(screenXY, shaderUniforms.uOpacity);
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (g(input.position.xy)) {
        discard;
    }
    return shaderUniforms.uTint;
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(indirectBoolChain);
    assert.ok(specialized);
    assert.equal(fragmentDiscards(specialized.program.fragment), false);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 16, op: "lt", clause: 0, value: 1 },
    ]);
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([1, 1, 1, 1, 1.0]),
        ),
        true,
    );
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([1, 1, 1, 1, 0.5]),
        ),
        false,
    );

    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bfn g\b/);
    assert.doesNotMatch(wgsl, /\bfn f\b/);
    assert.doesNotMatch(wgsl, /\bfn h\b/);

    const indirectVoidHelper = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uParams:vec4<f32>"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn hash01(p: vec2<f32>) -> f32 {
    let r = fract(p * 0.1031);
    return r.x;
}
fn maybeDitherDiscard(screenXY: vec2<f32>, opacityIn: f32) {
    let opacity = saturate(opacityIn);
    if (opacity < hash01(floor(screenXY))) {
        discard;
    }
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    maybeDitherDiscard(input.position.xy, shaderUniforms.uParams.w);
    return vec4<f32>(1.0);
}
`,
        }),
    );

    const specializedVoid = specializeNoDiscardFragment(indirectVoidHelper);
    assert.ok(specializedVoid);
    assert.deepEqual(specializedVoid.guards, [
        { byteOffset: 12, op: "lt", clause: 0, value: 1 },
    ]);
    const voidWgsl = emitNativeWgslProgram(specializedVoid.program, "fragment");
    assert.doesNotMatch(voidWgsl, /\bdiscard\b/);
    assert.doesNotMatch(voidWgsl, /\bmaybeDitherDiscard\b/);
    assert.doesNotMatch(voidWgsl, /\bhash01\b/);
});

test("refuses non-strict <= / >=, sub-unit clamp bounds, negated range tests, and unbounded RHS", () => {
    const cases: Array<{ readonly label: string; readonly fragmentSource: string }> = [
        {
            label: "non-strict <= against fract()",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 1.0) <= fract(input.uv.x * 17.0)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "non-strict >= against fract()",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 1.0) >= fract(input.uv.x * 17.0)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "clamp upper bound 0.9 < 1.0",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 0.9) < fract(input.uv.x * 17.0)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "clamp lower bound 0.1 > 0.0 for >",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.1, 1.0) > fract(input.uv.x * 17.0)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "unbounded RHS sin()",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 1.0) < sin(input.uv.x * 17.0)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "unbounded RHS fract() + 0.1",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 1.0) < (fract(input.uv.x) + 0.1)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "helper with one return out of [0, 1]",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn maybeHigh(p: vec2<f32>) -> f32 {
    if (p.x > 0.5) {
        return 1.5;
    }
    return fract(p.y);
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(shaderUniforms.uOpacity, 0.0, 1.0) < maybeHigh(input.uv)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
        {
            label: "negated unit-interval comparison helper",
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn f(p: vec2<f32>, opacityIn: f32) -> bool {
    return clamp(opacityIn, 0.0, 1.0) < fract(p.x);
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (!f(input.uv, shaderUniforms.uOpacity)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        },
    ];

    for (const entry of cases) {
        const lowered = lowerWgslShaderProgram(
            makeProgram({
                uniforms: ["uOpacity:f32"],
                fragmentSource: entry.fragmentSource,
            }),
        );
        assert.equal(
            specializeNoDiscardFragment(lowered),
            undefined,
            `expected ${entry.label} to be refused`,
        );
    }
});
