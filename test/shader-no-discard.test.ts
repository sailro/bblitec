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
    vertexSource?: string;
    fragmentSource: string;
    uniforms?: string[];
    samplers?: string[];
    storageBuffers?: Array<{ name: string; type: string }>;
    defines?: Array<{ name: string; value: boolean | number }>;
}): ShaderMaterialProgramSource {
    return {
        name: "test-shader",
        vertexSource: options.vertexSource ?? simpleVertexSource,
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

/** Exact TypeScript mirror of C++ `can_use_no_discard_variant` for bounds/NaN/clause/storage verification. */
function evaluateNoDiscardGuards(
    guards: readonly NoDiscardGuard[],
    uniformBytes: Uint8Array,
    storageBuffers: ReadonlyArray<Uint8Array | undefined> = [],
): boolean {
    if (guards.length === 0) return true;
    const evalScalar = (
        op: NoDiscardGuard["op"],
        v: number,
        target: number,
    ): boolean => {
        switch (op) {
            case "gt":
                return v > target;
            case "ge":
                return v >= target;
            case "lt":
                return v < target;
            case "le":
                return v <= target;
            case "ne":
                return v !== target;
            case "eq":
                return v === target;
        }
    };
    const evalRange = (
        op: NoDiscardGuard["op"],
        minV: number,
        maxV: number,
        target: number,
    ): boolean => {
        switch (op) {
            case "gt":
                return maxV > target;
            case "ge":
                return maxV >= target;
            case "lt":
                return minV < target;
            case "le":
                return minV <= target;
            case "ne":
                return minV !== target || maxV !== target;
            case "eq":
                return minV <= target && target <= maxV;
        }
    };
    const uniformView = new DataView(
        uniformBytes.buffer,
        uniformBytes.byteOffset,
        uniformBytes.byteLength,
    );
    let clauseMask = 0;
    let deadMask = 0;
    for (const g of guards) {
        if (g.clause < 0 || g.clause >= 8) return false;
        const bit = 1 << g.clause;
        clauseMask |= bit;
        if ((deadMask & bit) !== 0) continue;
        const target = Math.fround(g.value);
        const source = g.source ?? "uniform";
        let mayDiscard = true;
        if (source === "uniform") {
            if (g.byteOffset + 4 > uniformBytes.byteLength) continue;
            const v = uniformView.getFloat32(g.byteOffset, true);
            if (Number.isNaN(v)) continue;
            mayDiscard = evalScalar(g.op, v, target);
        } else if (source === "storage_scalar") {
            const buf =
                g.storageSlot !== undefined
                    ? storageBuffers[g.storageSlot]
                    : undefined;
            if (!buf || g.byteOffset + 4 > buf.byteLength) continue;
            const bufView = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
            const v = bufView.getFloat32(g.byteOffset, true);
            if (Number.isNaN(v)) continue;
            mayDiscard = evalScalar(g.op, v, target);
        } else {
            const buf =
                g.storageSlot !== undefined
                    ? storageBuffers[g.storageSlot]
                    : undefined;
            if (!buf || buf.byteLength < 4 || buf.byteLength % 4 !== 0)
                continue;
            const bufView = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
            const count = buf.byteLength / 4;
            let minV = bufView.getFloat32(0, true);
            let maxV = minV;
            let hasNaN = Number.isNaN(minV);
            for (let i = 1; i < count && !hasNaN; ++i) {
                const v = bufView.getFloat32(i * 4, true);
                if (Number.isNaN(v)) {
                    hasNaN = true;
                } else {
                    if (v < minV) minV = v;
                    if (v > maxV) maxV = v;
                }
            }
            if (hasNaN) continue;
            mayDiscard = evalRange(g.op, minV, maxV, target);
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

test("specializes storage-buffer loop-count guard, compound uniform clause, and redundant conjunct elimination", () => {
    const lowered = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uMaterialize:vec4<f32>", "uFade:f32"],
            storageBuffers: [
                { name: "uClipData", type: "array<vec4<f32>>" },
                { name: "uFadeList", type: "array<vec4<f32>>" },
            ],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
fn clipVolumeHit(wp: vec3<f32>) -> bool {
    let n = i32((uClipData[0]).x);
    for (var i = 0; (i < n); i = (i + 1)) {
        let box = uClipData[(1 + i)];
        if (distance(wp, box.xyz) < box.w) {
            return true;
        }
    }
    return false;
}
fn fadeHash(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}
fn fadeContains(hostId: f32) -> bool {
    if (hostId <= 0.0) {
        return false;
    }
    var low = 0u;
    var high = u32(max((uFadeList[0]).x, 0.0));
    loop {
        if (low >= high) {
            break;
        }
        let mid = low + ((high - low) >> 1u);
        if ((uFadeList[1u + mid]).x < hostId) {
            low = mid + 1u;
        } else {
            high = mid;
        }
    }
    return (low < high) && ((uFadeList[1u + low]).x == hostId);
}
fn fadeDiscard(hostId: f32, screenXY: vec2<f32>) -> bool {
    let fade = shaderUniforms.uFade;
    return (((fade > 0.001) && fadeContains(hostId)) && (fade > fadeHash(floor(screenXY))));
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clipVolumeHit(input.worldPos)) {
        discard;
    }
    let mz = shaderUniforms.uMaterialize;
    if (((mz.z > 0.0001) && (mz.w < 0.999))) {
        if (distance(input.worldPos.xz, mz.xy) <= mz.z) {
            if (input.uv.x > mz.w) {
                discard;
            }
        }
    }
    if (fadeDiscard(input.worldPos.x, input.position.xy)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(lowered);
    assert.ok(specialized);
    assert.equal(fragmentDiscards(specialized.program.fragment), false);
    assert.deepEqual(specialized.guards, [
        {
            byteOffset: 0,
            op: "ge",
            clause: 0,
            value: 1,
            source: "storage_scalar",
            storageSlot: 0,
        },
        {
            byteOffset: 0,
            op: "lt",
            clause: 1,
            value: -2147483648,
            source: "storage_scalar",
            storageSlot: 0,
        },
        { byteOffset: 8, op: "gt", clause: 2, value: 0.0001 },
        { byteOffset: 12, op: "lt", clause: 2, value: 0.999 },
        { byteOffset: 16, op: "gt", clause: 3, value: 0.001 },
    ]);

    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bclipVolumeHit\b/);
    assert.doesNotMatch(wgsl, /\bfadeDiscard\b/);

    // All clauses dead: clip count = 0.0, materialize disabled (z == 0), fade == 0.
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([0, 0, 0, 0.5, 0]),
            [packFloats([0, 0, 0, 0])],
        ),
        true,
    );
    // Clause 0 dead via i32(0.5) == 0, clause 1 dead via mz.w >= 0.999 (even when mz.z > 0.0001), clause 2 dead at boundary fade == 0.001.
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([0, 0, 5.0, 0.999, 0.001]),
            [packFloats([0.5, 0, 0, 0])],
        ),
        true,
    );
    // Clip count == 1.0 -> clause 0 active -> must NOT use no_discard.
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([0, 0, 0, 1.0, 0]),
            [packFloats([1.0, 0, 0, 0])],
        ),
        false,
    );
    // NaN in storage scalar or missing storage buffer -> conservative refusal.
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([0, 0, 0, 1.0, 0]),
            [packFloats([Number.NaN, 0, 0, 0])],
        ),
        false,
    );
    assert.equal(
        evaluateNoDiscardGuards(
            specialized.guards,
            packFloats([0, 0, 0, 1.0, 0]),
            [undefined],
        ),
        false,
    );
});

test("specializes for-loop entry bounds with biased u32/i32 casts and preserves non-local loop initializers", () => {
    const biasedLoop = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uCount:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let n = u32(shaderUniforms.uCount + 0.5);
    var i: u32 = 9u;
    for (i = 0u; i < n; i = i + 1u) {
        if (input.uv.x > 0.5) {
            discard;
        }
    }
    return vec4<f32>(f32(i), 0.0, 0.0, 1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(biasedLoop);
    assert.ok(specialized);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 0, op: "ne", clause: 0, value: 0 },
    ]);
    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bfor\s*\(/);
    // Outer variable assignment `i = 0u;` must be preserved when the dead loop is stripped.
    assert.match(wgsl, /i = 0u;/);
});

test("specializes @interpolate(flat) vertex varyings sourced from read-only vertex storage buffers", () => {
    const flatVertexSource = `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
fn readPresence(index: u32) -> f32 {
    return uPresence[(index >> 2u)][(index & 3u)];
}
@vertex fn mainVertex(input: VertexInput, @builtin(instance_index) iidx: u32) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
    out.vPresence = readPresence(iidx);
    return out;
}
`;

    // Color shader with both uniform and flat-varying storage_all guards.
    const colorProgram = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: flatVertexSource,
            uniforms: ["uOpacity:f32"],
            storageBuffers: [{ name: "uPresence", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
fn ditherHash(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}
fn ditherDoor(screenXY: vec2<f32>, opacityIn: f32) -> bool {
    let opacity = clamp(opacityIn, 0.0, 1.0);
    return opacity < ditherHash(floor(screenXY));
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (ditherDoor(input.position.xy, shaderUniforms.uOpacity)) {
        discard;
    }
    if (ditherDoor(input.position.xy, input.vPresence)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );

    const specializedColor = specializeNoDiscardFragment(colorProgram);
    assert.ok(specializedColor);
    assert.equal(fragmentDiscards(specializedColor.program.fragment), false);
    assert.deepEqual(specializedColor.guards, [
        { byteOffset: 0, op: "lt", clause: 0, value: 1 },
        {
            byteOffset: 0,
            op: "lt",
            clause: 1,
            value: 1,
            source: "storage_all",
            storageSlot: 0,
        },
    ]);
    assert.doesNotMatch(
        emitNativeWgslProgram(specializedColor.program, "fragment"),
        /\bdiscard\b/,
    );

    // All presence floats >= 1.0 and uniform opacity == 1.0 -> dead.
    assert.equal(
        evaluateNoDiscardGuards(specializedColor.guards, packFloats([1.0]), [
            packFloats([1.0, 1.0, 1.25, 1.0]),
        ]),
        true,
    );
    // Any single float < 1.0 -> must discard.
    assert.equal(
        evaluateNoDiscardGuards(specializedColor.guards, packFloats([1.0]), [
            packFloats([1.0, 1.0, 0.99, 1.0]),
        ]),
        false,
    );
    // Any NaN or empty / unaligned storage buffer -> conservative refusal.
    assert.equal(
        evaluateNoDiscardGuards(specializedColor.guards, packFloats([1.0]), [
            packFloats([1.0, Number.NaN, 1.0, 1.0]),
        ]),
        false,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedColor.guards, packFloats([1.0]), [
            new Uint8Array(0),
        ]),
        false,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedColor.guards, packFloats([1.0]), [
            new Uint8Array(6),
        ]),
        false,
    );

    // Depth-only shadow caster with NO fragment uniforms and ONLY the flat-varying storage_all guard.
    const casterProgram = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: flatVertexSource,
            storageBuffers: [{ name: "uPresence", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
fn ditherHash(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}
@fragment fn mainFragment(input: VertexOutput) {
    if (clamp(input.vPresence, 0.0, 1.0) < ditherHash(floor(input.position.xy))) {
        discard;
    }
}
`,
        }),
    );

    const specializedCaster = specializeNoDiscardFragment(casterProgram);
    assert.ok(specializedCaster);
    assert.deepEqual(specializedCaster.guards, [
        {
            byteOffset: 0,
            op: "lt",
            clause: 0,
            value: 1,
            source: "storage_all",
            storageSlot: 0,
        },
    ]);
    assert.doesNotMatch(
        emitNativeWgslProgram(specializedCaster.program, "fragment"),
        /\bdiscard\b/,
    );
});

test("refuses unsound storage, int-cast, loop-bound, non-flat varying, and shadowed-param cases", () => {
    // 1. Non-flat varying must be refused (interpolation could drift below 1.0).
    const nonFlat = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) vPresence: f32,
};
@vertex fn mainVertex(input: VertexInput, @builtin(instance_index) iidx: u32) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
    out.vPresence = uPresence[iidx].x;
    return out;
}
`,
            storageBuffers: [{ name: "uPresence", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) vPresence: f32,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(input.vPresence, 0.0, 1.0) < fract(input.uv.x)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(nonFlat), undefined);

    // 2. Flat varying modified on one vertex branch must be refused.
    const branchModified = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
@vertex fn mainVertex(input: VertexInput, @builtin(instance_index) iidx: u32) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
    out.vPresence = uPresence[iidx].x;
    if (iidx > 0u) {
        out.vPresence = 0.5;
    }
    return out;
}
`,
            storageBuffers: [{ name: "uPresence", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(input.vPresence, 0.0, 1.0) < fract(input.uv.x)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(branchModified), undefined);

    // 3. Flat varying transformed by arithmetic in vertex shader must be refused.
    const scaledVarying = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
@vertex fn mainVertex(input: VertexInput, @builtin(instance_index) iidx: u32) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
    out.vPresence = uPresence[iidx].x * 0.5;
    return out;
}
`,
            storageBuffers: [{ name: "uPresence", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (clamp(input.vPresence, 0.0, 1.0) < fract(input.uv.x)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(scaledVarying), undefined);

    // 4. Non-float storage buffer (`array<u32>`) must be refused.
    const uintStorage = lowerWgslShaderProgram(
        makeProgram({
            storageBuffers: [{ name: "uFlags", type: "array<u32>" }],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (uFlags[0] != 0u) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(uintStorage), undefined);

    // 5. `0u <= u32(uCount)` always executes at least once -> must be refused.
    const inclusiveUintLoop = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uCount:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let n = u32(shaderUniforms.uCount);
    for (var i = 0u; i <= n; i = i + 1u) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(inclusiveUintLoop), undefined);

    // 6. `0 <= i32(uCount)` executes when uCount == 0.0 -> guard must be `gt -1`, NOT dead at 0.0.
    const inclusiveIntLoop = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uCount:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let n = i32(shaderUniforms.uCount);
    for (var i = 0; i <= n; i = i + 1) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedInclusive = specializeNoDiscardFragment(inclusiveIntLoop);
    assert.ok(specializedInclusive);
    assert.deepEqual(specializedInclusive.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: -1 },
        { byteOffset: 0, op: "lt", clause: 1, value: -2147483648 },
    ]);
    assert.equal(
        evaluateNoDiscardGuards(specializedInclusive.guards, packFloats([0.0])),
        false,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedInclusive.guards, packFloats([-1.0])),
        true,
    );

    // 7. Bias >= 1.0 inside `i32(uCount + 1.0)` must be refused (`i32(0.0 + 1.0) == 1`).
    const unsafeBias = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uCount:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let n = i32(shaderUniforms.uCount + 1.0);
    for (var i = 0; i < n; i = i + 1) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(unsafeBias), undefined);

    // 8. `i32(uCount) != 0` is true for -1.0 -> guard must be `ne 0` (NOT `ge 1`).
    const signedNonZero = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uCount:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (i32(shaderUniforms.uCount) != 0) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedSignedNe = specializeNoDiscardFragment(signedNonZero);
    assert.ok(specializedSignedNe);
    assert.deepEqual(specializedSignedNe.guards, [
        { byteOffset: 0, op: "ne", clause: 0, value: 0 },
    ]);
    assert.equal(
        evaluateNoDiscardGuards(specializedSignedNe.guards, packFloats([-1.0])),
        false,
    );
    assert.equal(
        evaluateNoDiscardGuards(specializedSignedNe.guards, packFloats([0.0])),
        true,
    );

    // 9. Helper parameter named `input` must NOT alias fragment entry's flat varying.
    const shadowedHelperParam = lowerWgslShaderProgram(
        makeProgram({
            vertexSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
@vertex fn mainVertex(input: VertexInput, @builtin(instance_index) iidx: u32) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position, 1.0);
    out.uv = input.uv;
    out.worldPos = input.position;
    out.vPresence = uPresence[iidx].x;
    return out;
}
`,
            storageBuffers: [{ name: "uPresence", type: "array<vec4<f32>>" }],
            fragmentSource: `
struct FakeIn {
    vPresence: f32,
};
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
    @location(2) @interpolate(flat) vPresence: f32,
};
fn checkFake(input: FakeIn, uvx: f32) -> bool {
    return clamp(input.vPresence, 0.0, 1.0) < fract(uvx);
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let fake = FakeIn(input.uv.x);
    if (checkFake(fake, input.uv.x)) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    assert.equal(specializeNoDiscardFragment(shadowedHelperParam), undefined);
});

test("rejects out-of-range f32 and +/-Infinity for unbiased i32(f32) range guards while accepting in-range values", () => {
    const outOfRangeValues = [
        1e20,
        -1e20,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.NaN,
    ];

    // 1. `i32(u) <= 0`: mayBeTrue = (u < 1) || (u >= 2147483648).
    const leZero = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uVal:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (i32(shaderUniforms.uVal) <= 0) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedLe = specializeNoDiscardFragment(leZero);
    assert.ok(specializedLe);
    assert.deepEqual(specializedLe.guards, [
        { byteOffset: 0, op: "lt", clause: 0, value: 1 },
        { byteOffset: 0, op: "ge", clause: 1, value: 2147483648 },
    ]);
    assert.doesNotMatch(
        emitNativeWgslProgram(specializedLe.program, "fragment"),
        /\bdiscard\b/,
    );
    for (const v of [...outOfRangeValues, 2147483648, 0.0, 0.5, -1.0]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedLe.guards, packFloats([v])),
            false,
            `expected i32(u) <= 0 to reject u=${v}`,
        );
    }
    for (const v of [1.0, 42.5, 2147483520]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedLe.guards, packFloats([v])),
            true,
            `expected i32(u) <= 0 to accept in-range u=${v}`,
        );
    }

    // 2. `i32(u) > 0`: mayBeTrue = (u >= 1) || (u < -2147483648).
    const gtZero = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uVal:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (i32(shaderUniforms.uVal) > 0) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedGt = specializeNoDiscardFragment(gtZero);
    assert.ok(specializedGt);
    assert.deepEqual(specializedGt.guards, [
        { byteOffset: 0, op: "ge", clause: 0, value: 1 },
        { byteOffset: 0, op: "lt", clause: 1, value: -2147483648 },
    ]);
    assert.doesNotMatch(
        emitNativeWgslProgram(specializedGt.program, "fragment"),
        /\bdiscard\b/,
    );
    for (const v of [...outOfRangeValues, 1.0, 42.0]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedGt.guards, packFloats([v])),
            false,
            `expected i32(u) > 0 to reject u=${v}`,
        );
    }
    for (const v of [0.0, 0.5, -1.0, -2147483648]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedGt.guards, packFloats([v])),
            true,
            `expected i32(u) > 0 to accept in-range u=${v}`,
        );
    }

    // 3. `i32(u) < 0`, `i32(u) >= 0`, and early-out `mayBeFalse` path.
    const ltZero = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uVal:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (i32(shaderUniforms.uVal) < 0) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedLt = specializeNoDiscardFragment(ltZero);
    assert.ok(specializedLt);
    assert.deepEqual(specializedLt.guards, [
        { byteOffset: 0, op: "le", clause: 0, value: -1 },
        { byteOffset: 0, op: "ge", clause: 1, value: 2147483648 },
    ]);
    for (const v of [...outOfRangeValues, -1.0]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedLt.guards, packFloats([v])),
            false,
            `expected i32(u) < 0 to reject u=${v}`,
        );
    }
    for (const v of [-0.5, 0.0, 2147483520]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedLt.guards, packFloats([v])),
            true,
            `expected i32(u) < 0 to accept in-range u=${v}`,
        );
    }

    const geZero = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uVal:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (i32(shaderUniforms.uVal) >= 0) {
        discard;
    }
    return vec4<f32>(1.0);
}
`,
        }),
    );
    const specializedGe = specializeNoDiscardFragment(geZero);
    assert.ok(specializedGe);
    assert.deepEqual(specializedGe.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: -1 },
        { byteOffset: 0, op: "lt", clause: 1, value: -2147483648 },
    ]);
    for (const v of [...outOfRangeValues, -0.5, 0.0, 1.0]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedGe.guards, packFloats([v])),
            false,
            `expected i32(u) >= 0 to reject u=${v}`,
        );
    }
    for (const v of [-1.0, -42.5, -2147483648]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedGe.guards, packFloats([v])),
            true,
            `expected i32(u) >= 0 to accept in-range u=${v}`,
        );
    }

    const earlyOutLe = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uVal:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    if (i32(shaderUniforms.uVal) <= 0) {
        return vec4<f32>(1.0);
    }
    discard;
}
`,
        }),
    );
    const specializedEarlyOut = specializeNoDiscardFragment(earlyOutLe);
    assert.ok(specializedEarlyOut);
    assert.deepEqual(specializedEarlyOut.guards, [
        { byteOffset: 0, op: "ge", clause: 0, value: 1 },
        { byteOffset: 0, op: "lt", clause: 1, value: -2147483648 },
    ]);
    for (const v of [...outOfRangeValues, 1.0]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedEarlyOut.guards, packFloats([v])),
            false,
            `expected early-out i32(u) <= 0 to reject u=${v}`,
        );
    }
    for (const v of [0.0, 0.5, -2147483648]) {
        assert.equal(
            evaluateNoDiscardGuards(specializedEarlyOut.guards, packFloats([v])),
            true,
            `expected early-out i32(u) <= 0 to accept in-range u=${v}`,
        );
    }
});

test("wraps retained side-effecting local decl initializers of folded for-loops in nested blocks", () => {
    const program = lowerWgslShaderProgram(
        makeProgram({
            uniforms: ["uGate:f32"],
            fragmentSource: `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) worldPos: vec3<f32>,
};
var<private> gAccum: i32 = 0;
fn sideEffectFn() -> i32 {
    gAccum = gAccum + 1;
    return 0;
}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    for (var i = sideEffectFn(); shaderUniforms.uGate > 0.5; i = i + 1) {
        discard;
    }
    for (var i = sideEffectFn(); shaderUniforms.uGate > 0.5; i = i + 1) {
        discard;
    }
    return vec4<f32>(f32(gAccum), 0.0, 0.0, 1.0);
}
`,
        }),
    );

    const specialized = specializeNoDiscardFragment(program);
    assert.ok(specialized);
    assert.equal(fragmentDiscards(specialized.program.fragment), false);
    assert.deepEqual(specialized.guards, [
        { byteOffset: 0, op: "gt", clause: 0, value: 0.5 },
    ]);

    const bodyStatements = specialized.program.fragment.entryPoint.statements;
    const blockStatements = bodyStatements.filter(
        (stmt): stmt is Extract<typeof stmt, { kind: "block" }> =>
            stmt.kind === "block",
    );
    assert.equal(blockStatements.length, 2);
    for (const block of blockStatements) {
        assert.equal(block.statements.length, 1);
        assert.equal(block.statements[0]?.kind, "var");
        if (block.statements[0]?.kind === "var") {
            assert.equal(block.statements[0].name, "i");
        }
    }

    const wgsl = emitNativeWgslProgram(specialized.program, "fragment");
    assert.doesNotMatch(wgsl, /\bdiscard\b/);
    assert.doesNotMatch(wgsl, /\bfor\s*\(/);
    const nestedVarBlocks = wgsl.match(/\{\s*var i = sideEffectFn\(\);\s*\}/g);
    assert.equal(nestedVarBlocks?.length, 2);
});
