import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { GeneratedTree } from "../src/generated-tree.js";
import { GPU_VERTEX_ATTRIBUTES } from "../src/gpu-vertex-attributes.js";
import { LoweringContext } from "../src/lowering/context.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import { composeThinInstanceCullShaders } from "../src/pinned-instance-cull.js";
import {
    instanceStagePayloadLimit,
    type InstanceStagePlan,
} from "../src/shader-instance-stage.js";
import {
    lowerWgslShaderProgram,
    shaderInstanceLanes,
} from "../src/shader-ir.js";
import type { ShaderMaterialProgramSource } from "../src/shader-material-programs.js";
import {
    DEFAULT_UPSTREAM_EMIT_OPTIONS,
    emitUpstreamGenerated,
} from "../src/upstream-lower.js";
import {
    entryPointOf,
    reachedFixtureProgram,
    testShaderProgram,
} from "./shader-program-fixtures.js";
import {
    emitNativeInstanceStage,
    emitNativeWgslProgram,
    type NativeInstanceStage,
} from "../src/shader-wgsl-emitter.js";

// A cull module in the shape of the pinned `thin-instance-gpu-culling.ts`: the
// lowerer hands `emitNativeInstanceStage` the pin's own text.
const cullNoColor = `
struct CullParams { planes: array<vec4<f32>, 6>, meshWorld: mat4x4<f32>, localSphere: vec4<f32>, count: u32, boundsPad: f32 };
@group(0) @binding(0) var<storage, read> srcMatrices: array<mat4x4<f32>>;
@group(0) @binding(1) var<storage, read_write> dstMatrices: array<mat4x4<f32>>;
@group(0) @binding(2) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(3) var<uniform> params: CullParams;
fn visible(world: mat4x4<f32>) -> bool {
    let center = (world * vec4<f32>(params.localSphere.xyz, 1.0)).xyz;
    let radius = params.localSphere.w * length(world[0].xyz) + params.boundsPad;
    for (var i = 0u; i < 6u; i++) {
        let p = params.planes[i];
        if (dot(p.xyz, center) + p.w < -radius) { return false; }
    }
    return true;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.count) { return; }
    let world = params.meshWorld * srcMatrices[i];
    if (!visible(world)) { return; }
    let outIndex = atomicAdd(&args[1], 1u);
    dstMatrices[outIndex] = srcMatrices[i];
}
`;
const cullColor = `${cullNoColor}
@group(0) @binding(4) var<storage, read> srcColors: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> dstColors: array<vec4<f32>>;
@compute @workgroup_size(64) fn mainColor(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.count) { return; }
    let world = params.meshWorld * srcMatrices[i];
    if (!visible(world)) { return; }
    let outIndex = atomicAdd(&args[1], 1u);
    dstMatrices[outIndex] = srcMatrices[i];
    dstColors[outIndex] = srcColors[i];
}
`;

const output = `
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};
`;

interface Shape {
    /** The body of `mainVertex(input: VertexInput) -> VertexOutput`. */
    body: string;
    /** Module-scope declarations ahead of the entry. */
    declarations?: string;
    samplers?: string[];
    storageBuffers?: ShaderMaterialProgramSource["storageBuffers"];
    instances?: boolean;
    colors?: boolean;
    /** Replaces the whole vertex module. */
    vertexSource?: string;
}

function source(shape: Shape): ShaderMaterialProgramSource {
    return testShaderProgram({
        name: "instance-stage-fixture",
        vertexSource:
            shape.vertexSource ??
            `${output}${shape.declarations ?? ""}
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
${shape.body}
    return out;
}
`,
        fragmentSource: `${output}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    return vec4<f32>(input.uv, 0.0, 1.0);
}
`,
        uniforms: [
            "viewProjection",
            "uTime:f32",
            "uAmp:f32",
            "uCut:f32",
            "uScale:vec2<f32>",
        ],
        samplers: shape.samplers ?? ["heightTex"],
        ...(shape.storageBuffers
            ? { storageBuffers: shape.storageBuffers }
            : {}),
        ...(shape.instances === false ? {} : { useThinInstances: true }),
        ...(shape.colors ? { useThinInstanceColors: true } : {}),
    });
}

function split(
    shape: Shape,
    triangleList = true,
): NativeInstanceStage | { refusal: string } {
    return emitNativeInstanceStage(
        lowerWgslShaderProgram(source(shape)),
        triangleList,
        (colors) => (colors ? cullColor : cullNoColor),
    );
}

function staged(shape: Shape): NativeInstanceStage {
    const stage = split(shape);
    if ("refusal" in stage) assert.fail(`refused: ${stage.refusal}`);
    return stage;
}

function refusal(shape: Shape, triangleList = true): string {
    const stage = split(shape, triangleList);
    if (!("refusal" in stage)) assert.fail("the stage was split");
    return stage.refusal;
}

const cutSources = (plan: InstanceStagePlan): string[] =>
    plan.cuts.map(({ source: text }) => text);

/** The vertex entry point, without the declarations in front of it. */
const entryPoint = (wgsl: string): string =>
    entryPointOf(wgsl, "fn mainVertex(");

/** One instance's height and sway: a fetch and trig over the instance alone. */
const instanceWork = `
    let origin = input.world3.xyz;
    let height = textureSampleLevel(heightTex, heightTexSampler, origin.xz * shaderUniforms.uScale, 0.0).r;
    let sway = sin(origin.x * 0.37 + shaderUniforms.uTime) * cos(origin.z * 0.11 + shaderUniforms.uTime);
`;
const vertexWork = `
    let local = input.position * vec3<f32>(1.0, height, 1.0) + vec3<f32>(sway * input.uv.y, 0.0, 0.0);
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + local, 1.0);
    out.uv = input.uv;
`;

test("an instanced stage with instance-invariant fetches and trig is split", () => {
    const stage = staged({ body: instanceWork + vertexWork });
    const { plan } = stage;

    assert.ok(plan.payloadCount >= 1);
    assert.ok(plan.payloadCount <= instanceStagePayloadLimit);
    assert.equal(plan.hoisted.textureFetches, 1);
    assert.equal(plan.hoisted.transcendentals, 2);
    assert.equal(plan.residual.textureFetches, 0);
    assert.equal(plan.residual.transcendentals, 0);

    // The staged vertex stage reads the payload and repeats none of the work.
    assert.doesNotMatch(stage.vertex, /textureSampleLevel|\bsin\(|\bcos\(/);
    for (const [record, location] of plan.payloadLocations.entries())
        assert.match(
            stage.vertex,
            new RegExp(
                `@location\\(${location}\\) ${plan.payloadMembers[record]}: vec4<f32>`,
            ),
        );

    // The cull entry evaluates it once per surviving instance.
    assert.match(stage.compute, /fn visible\(world: mat4x4<f32>\) -> bool/);
    assert.match(
        stage.compute,
        /textureSampleLevel\(heightTex, heightTexSampler/,
    );
    assert.match(stage.compute, /\bsin\(/);
    assert.match(
        stage.compute,
        new RegExp(
            `${plan.recordsName}\\[\\(\\(outIndex \\* ${plan.payloadCount}u\\) \\+ 0u\\)\\] = `,
        ),
    );
    assert.equal(stage.computeEntryPoint, plan.entryName);
    assert.equal(stage.colors, false);
});

test("the payload takes attribute locations nothing else declares", () => {
    const stage = staged({ body: instanceWork + vertexWork, colors: true });
    const reserved = new Set(
        [...Object.values(GPU_VERTEX_ATTRIBUTES), ...shaderInstanceLanes].map(
            ({ location }) => location,
        ),
    );

    for (const location of stage.plan.payloadLocations)
        assert.ok(!reserved.has(location), `location ${location} is taken`);
    assert.equal(
        new Set(stage.attributeLocations).size,
        stage.attributeLocations.length,
    );
    assert.ok(stage.attributeLocations.length <= 16);
    assert.deepEqual(
        stage.attributeLocations.slice(-stage.plan.payloadCount),
        stage.plan.payloadLocations,
    );
    // The program's own vertex stage is the one every other draw keeps.
    assert.doesNotMatch(
        emitNativeWgslProgram(
            lowerWgslShaderProgram(
                source({ body: instanceWork + vertexWork, colors: true }),
            ),
            "vertex",
        ),
        new RegExp(stage.plan.payloadMembers[0]!),
    );
});

test("an instance-invariant collapse drops the instance in the cull entry", () => {
    const stage = staged({
        body: `${instanceWork}
    if (height < shaderUniforms.uCut) {
        out.position = vec4<f32>(0.0, 0.0, 0.0, 1.0);
        out.uv = vec2<f32>(0.0);
        return out;
    }
${vertexWork}`,
    });

    assert.equal(stage.plan.culledReturns, 1);
    const drop = stage.compute.indexOf(`.${stage.plan.keepMember}) {`);
    const append = stage.compute.indexOf("atomicAdd(&args[1], 1u)");
    assert.ok(drop >= 0 && drop < append, "the drop precedes the append");
    // The staged vertex stage no longer tests what the cull entry decided.
    assert.doesNotMatch(entryPoint(stage.vertex), /uCut/);
});

test("a collapse that depends on the vertex stays in the vertex stage", () => {
    const perVertexGuard = staged({
        body: `${instanceWork}
    if (input.uv.y < shaderUniforms.uCut) {
        out.position = vec4<f32>(0.0, 0.0, 0.0, 1.0);
        out.uv = vec2<f32>(0.0);
        return out;
    }
${vertexWork}`,
    });
    assert.equal(perVertexGuard.plan.culledReturns, 0);
    assert.match(entryPoint(perVertexGuard.vertex), /uCut/);

    const perVertexPosition = staged({
        body: `${instanceWork}
    if (height < shaderUniforms.uCut) {
        out.position = vec4<f32>(input.position, 1.0);
        out.uv = vec2<f32>(0.0);
        return out;
    }
${vertexWork}`,
    });
    assert.equal(perVertexPosition.plan.culledReturns, 0);
});

test("an arm that draws the instance before it drops it stays in the vertex stage", () => {
    const stage = staged({
        body: `${instanceWork}
    if (height < shaderUniforms.uCut) {
        if (sway > 0.0) {
            out.position = vec4<f32>(input.position, 1.0);
            out.uv = input.uv;
            return out;
        }
        out.position = vec4<f32>(0.0, 0.0, 0.0, 1.0);
        out.uv = vec2<f32>(0.0);
        return out;
    }
${vertexWork}`,
    });
    const vertex = entryPoint(stage.vertex);

    // The trailing return still drops the instance in the cull entry.
    assert.equal(stage.plan.culledReturns, 1);
    // An instance the inner return draws takes the arm's own position, not
    // the work after the branch: both conditions and the return are kept.
    assert.match(
        vertex,
        /if \(\(input\.\w+\.\w > 0\.5\)\) \{\s+if \(\(input\.\w+\.\w > 0\.5\)\) \{\s+out\.position = vec4<f32>\(input\.position, 1\.0\);/,
    );
    // The inner return and the entry's last one; the drop is not repeated.
    assert.equal(vertex.match(/return out;/g)?.length, 2);
    // The instance stage decides both exits, the drawn one first.
    const evaluate = stage.compute.slice(
        stage.compute.indexOf(`fn ${stage.plan.stageFunction.name}(`),
    );
    const drawn = evaluate.indexOf(`${stage.plan.stageResult.name}(true`);
    const dropped = evaluate.indexOf(`${stage.plan.stageResult.name}(false`);
    assert.ok(
        drawn >= 0 && drawn < dropped,
        "the drawn exit precedes the drop",
    );

    // Without a last return to fall through to, the stage is not split.
    assert.match(
        refusal({
            body: "",
            vertexSource: `${output}
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
${instanceWork}
    if (height < shaderUniforms.uCut) {
        if (sway > 0.0) {
            out.position = vec4<f32>(input.position, 1.0);
            return out;
        }
        out.position = vec4<f32>(0.0, 0.0, 0.0, 1.0);
        return out;
    } else {
${vertexWork}
        return out;
    }
}
`,
        }),
        /both drops and draws the instance/,
    );
});

test("a local const stays a const-expression in both stages", () => {
    const stage = staged({
        body: `${instanceWork}
    const lean = sin(0.5) * 0.25;
    out.position = shaderSystem.viewProjection * vec4<f32>(input.position.x + lean, height, input.position.z, 1.0);
    out.uv = input.uv;`,
    });

    // The additive consumer reads the const as written: no payload record
    // can stand in a const-expression.
    assert.match(
        entryPoint(stage.vertex),
        /const lean = \(sin\(0\.5\) \* 0\.25\);/,
    );
    assert.ok(
        cutSources(stage.plan).every((text) => !/lean|sin\(0\.5\)/.test(text)),
        `the const is carried: ${cutSources(stage.plan).join(",")}`,
    );
    // The shader compiler evaluates it: neither stage is charged for it.
    assert.equal(stage.plan.hoisted.transcendentals, 0);
    assert.equal(stage.plan.residual.transcendentals, 0);
});

test("an increment addressed per vertex stays in the vertex stage", () => {
    const stage = staged({
        body: `${instanceWork}
    var arr = array<i32, 2>(i32(height * 8.0), 0);
    arr[i32(input.position.x)]++;
    let bump = f32(arr[0]);
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + input.position * vec3<f32>(1.0, height, 1.0), 1.0);
    out.uv = input.uv * bump;`,
    });

    assert.match(
        entryPoint(stage.vertex),
        /arr\[i32\(input\.position\.x\)\]\+\+;/,
    );
    // The instance stage has no vertex to address the array by.
    assert.doesNotMatch(stage.compute, /\barr\b|input\.position/);
});

test("a read that may fault is not hoisted out of per-vertex control flow", () => {
    const body = (lift: string): string => `${instanceWork}
    let slot = u32(origin.y);
${lift}
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + input.position * vec3<f32>(1.0, height + lift, 1.0), 1.0);
    out.uv = input.uv;`;
    const storageBuffers = [{ name: "sceneData", type: "array<vec4<f32>>" }];

    // The source reads the buffer only where the per-vertex guard holds.
    const guarded = staged({
        body: body(`    var lift = 0.0;
    if (input.uv.y > 0.5 && slot < 4u) {
        lift = sin(sceneData[slot].x + shaderUniforms.uTime);
    }`),
        storageBuffers,
    });
    assert.ok(!guarded.plan.stageGlobals.includes("sceneData"));
    assert.match(
        entryPoint(guarded.vertex),
        /lift = sin\(\(\(sceneData\[slot\]\)\.x \+ shaderUniforms\.uTime\)\);/,
    );

    // So does a short circuit whose left operand is read per vertex.
    const shortCircuit = staged({
        body: body(
            "    let lift = select(0.0, 1.0, input.uv.y > 0.5 && sin(sceneData[slot].x + shaderUniforms.uTime) > 0.0);",
        ),
        storageBuffers,
    });
    assert.ok(!shortCircuit.plan.stageGlobals.includes("sceneData"));

    // Read for every vertex, the same value is carried from the instance stage.
    const unguarded = staged({
        body: body(
            "    let lift = sin(sceneData[slot].x + shaderUniforms.uTime);",
        ),
        storageBuffers,
    });
    assert.ok(unguarded.plan.stageGlobals.includes("sceneData"));
    assert.doesNotMatch(entryPoint(unguarded.vertex), /sceneData/);
});

test("an integer dot product is not carried as a float", () => {
    const stage = staged({
        body: `${instanceWork}
    let cell = dot(vec2<i32>(i32(height * 8.0), 2), vec2<i32>(3, 1));
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + input.position * vec3<f32>(1.0, height, 1.0), 1.0);
    out.uv = input.uv * f32(cell + i32(input.position.x));`,
    });
    const cuts = cutSources(stage.plan);

    // The payload carries floats: the product stays where its sum reads it,
    // over the float it is built from.
    assert.ok(
        cuts.every((text) => text !== "cell" && !text.startsWith("dot(")),
        `the product is carried: ${cuts.join(",")}`,
    );
    assert.match(
        entryPoint(stage.vertex),
        /let cell = dot\(vec2<i32>\(i32\(input\.\w+\.\w\), 2\), vec2<i32>\(3, 1\)\);/,
    );
});

test("a stage that draws lines keeps its one vertex stage", () => {
    // A collapsed instance rasterizes nothing only as triangles.
    assert.match(
        refusal(
            {
                body: `${instanceWork}
    if (height < shaderUniforms.uCut) {
        out.position = vec4<f32>(0.0, 0.0, 0.0, 1.0);
        out.uv = vec2<f32>(0.0);
        return out;
    }
${vertexWork}`,
            },
            false,
        ),
        /does not draw a triangle list/,
    );
});

test("stages that cannot or need not be split keep their one vertex stage", () => {
    // More cut values than a payload carries.
    const fetches = Array.from(
        { length: instanceStagePayloadLimit + 1 },
        (_, index) =>
            `    let c${index} = textureSampleLevel(heightTex, heightTexSampler, input.world3.xz * ${index + 1}.5, 0.0);`,
    ).join("\n");
    const uses = Array.from(
        { length: instanceStagePayloadLimit + 1 },
        (_, index) => `c${index} * input.position.x`,
    ).join(" + ");
    assert.match(
        refusal({
            body: `${fetches}
    out.position = ${uses};
    out.uv = input.uv;`,
        }),
        /payload records/,
    );

    assert.match(
        refusal({ body: instanceWork + vertexWork, instances: false }),
        /draws no thin instances/,
    );

    // Arithmetic alone is repeated per vertex rather than carried.
    assert.match(
        refusal({
            body: `
    let origin = input.world3.xyz * shaderUniforms.uAmp;
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + input.position, 1.0);
    out.uv = input.uv;`,
        }),
        /no instance-invariant value crosses into per-vertex work/,
    );

    // A few transcendental calls and no fetch do not pay for a cull dispatch.
    assert.match(
        refusal({
            body: `
    let origin = input.world3.xyz;
    let sway = sin(origin.x * 0.37 + shaderUniforms.uTime);
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + input.position * sway, 1.0);
    out.uv = input.uv;`,
        }),
        /transcendental calls and no texture fetch/,
    );

    // A depth-only caster returns its position alone.
    assert.match(
        refusal({
            body: "",
            vertexSource: `
@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> {
    let origin = input.world3.xyz;
    let height = textureSampleLevel(heightTex, heightTexSampler, origin.xz, 0.0).r;
    return shaderSystem.viewProjection * vec4<f32>(origin + input.position * height, 1.0);
}
`,
        }),
        /does not return a struct with a position/,
    );
});

test("a stage that still fetches per vertex keeps its one vertex stage", () => {
    const samplers = ["tintTex", "heightTex"];
    const tinted = (tint: string, declarations = ""): Shape => ({
        body: `${instanceWork}
    let tint = ${tint};
    let local = input.position * vec3<f32>(1.0, height, 1.0) + vec3<f32>(sway * input.uv.y, 0.0, 0.0);
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + local, 1.0);
    out.uv = input.uv * tint;`,
        declarations,
        samplers,
    });

    // The payload would ride beside a fetch every vertex still makes.
    assert.match(
        refusal(
            tinted(
                "textureSampleLevel(tintTex, tintTexSampler, input.uv, 0.0).r",
            ),
        ),
        /would keep 1 of its texture fetches per vertex/,
    );
    // A helper's fetch is the stage's own.
    assert.match(
        refusal(
            tinted(
                "tintAt(input.uv)",
                `
fn tintAt(uv: vec2<f32>) -> f32 {
    return textureSampleLevel(tintTex, tintTexSampler, uv, 0.0).r;
}`,
            ),
        ),
        /would keep 1 of its texture fetches per vertex/,
    );

    // Fetched over the instance alone, the same texture is hoisted with the rest.
    const stage = staged(
        tinted("textureSampleLevel(tintTex, tintTexSampler, origin.xz, 0.0).r"),
    );
    assert.equal(stage.plan.hoisted.textureFetches, 2);
    assert.equal(stage.plan.residual.textureFetches, 0);
    assert.doesNotMatch(entryPoint(stage.vertex), /textureSampleLevel/);
    assert.match(stage.compute, /textureSampleLevel\(tintTex, tintTexSampler/);
});

test("a product that feeds a sum is cut at its operands", () => {
    // `sin(..) * cos(..) + position.x` may contract to one fused multiply-add
    // in the vertex stage: carrying the rounded product would change its result.
    const fused = staged({
        body: `${instanceWork}
    out.position = shaderSystem.viewProjection * vec4<f32>(input.position.x + sway, height, input.position.z, 1.0);
    out.uv = input.uv;`,
    });
    const cuts = cutSources(fused.plan);
    assert.ok(
        !cuts.includes("sway"),
        `the product is carried: ${cuts.join(",")}`,
    );
    assert.ok(cuts.some((text) => text.startsWith("sin(")));
    assert.ok(cuts.some((text) => text.startsWith("cos(")));
    assert.match(
        entryPoint(fused.vertex),
        /let sway = \(input\.\w+\.x \* input\.\w+\.y\);/,
    );

    // Multiplied on, the same product is read as a rounded value and carried whole.
    const rounded = staged({
        body: `${instanceWork}
    out.position = shaderSystem.viewProjection * vec4<f32>(input.position.x * sway, height, input.position.z, 1.0);
    out.uv = input.uv;`,
    });
    assert.ok(cutSources(rounded.plan).includes("sway"));
    assert.doesNotMatch(entryPoint(rounded.vertex), /sway/);

    // A cheap product over a carried value is repeated where the sum reads it.
    const repeated = staged({
        body: `${instanceWork}
    let push = sway * shaderUniforms.uAmp;
    out.position = shaderSystem.viewProjection * vec4<f32>(input.position.x + push, height, input.position.z, 1.0);
    out.uv = input.uv;`,
    });
    assert.ok(cutSources(repeated.plan).every((text) => !/uAmp/.test(text)));
    assert.match(
        entryPoint(repeated.vertex),
        /let push = \(.* \* shaderUniforms\.uAmp\);/,
    );
});

test("the cull entry binds what the instance stage reads in the free group", () => {
    const stage = staged({
        body: `
    let origin = input.world3.xyz;
    let lift = sceneData[1u].x;
    let height = textureSampleLevel(heightTex, heightTexSampler, origin.xz * shaderUniforms.uScale, 0.0).r + lift;
    out.position = shaderSystem.viewProjection * vec4<f32>(origin + input.position * height, 1.0);
    out.uv = input.uv;`,
        samplers: ["tintTex", "heightTex"],
        storageBuffers: [{ name: "sceneData", type: "array<vec4<f32>>" }],
        colors: true,
    });
    const { bindings, plan } = stage;

    // The cull module's own bindings are group 0; the stage's follow it.
    assert.deepEqual(bindings, {
        group: 1,
        uniformBlock: 0,
        records: 1,
        firstSampler: 2,
        firstStorage: 6,
    });
    assert.deepEqual(
        [...plan.stageGlobals].sort(),
        ["heightTex", "heightTexSampler", "sceneData", "shaderUniforms"].sort(),
    );
    assert.match(
        stage.compute,
        /@group\(1\) @binding\(0\) var<uniform> shaderUniforms:/,
    );
    assert.match(
        stage.compute,
        new RegExp(
            `@group\\(1\\) @binding\\(1\\) var<storage, read_write> ${plan.recordsName}: array<vec4<f32>>;`,
        ),
    );
    // A sampler's binding is its declaration index, read or not by the stage.
    assert.match(stage.compute, /@group\(1\) @binding\(4\) var heightTex:/);
    assert.match(
        stage.compute,
        /@group\(1\) @binding\(5\) var heightTexSampler:/,
    );
    assert.match(
        stage.compute,
        /@group\(1\) @binding\(6\) var<storage, read> sceneData:/,
    );
    // The staged vertex stage reads the fetch from the payload.
    assert.doesNotMatch(entryPoint(stage.vertex), /heightTex/);

    // Instances with colours go through the pin's colour entry.
    assert.equal(stage.colors, true);
    assert.match(stage.compute, /dstColors\[outIndex\] = srcColors\[i\];/);
});

test("a buffer the vertex stage does not read cannot take a cull module name", () => {
    // The cull entry declares every buffer of the program beside the cull
    // module's own `params`.
    assert.match(
        refusal({
            body: instanceWork + vertexWork,
            storageBuffers: [{ name: "params", type: "array<vec4<f32>>" }],
        }),
        /both declare 'params'/,
    );
});

test("a uniform the instance stage reads reaches the cull entry", () => {
    const stage = staged({ body: instanceWork + vertexWork });

    assert.ok(stage.plan.stageGlobals.includes("shaderUniforms"));
    assert.match(stage.compute, /shaderUniforms\.uTime/);
    assert.match(stage.compute, /shaderUniforms\.uScale/);
    // What only the vertex stage reads stays there.
    assert.doesNotMatch(
        stage.compute.slice(
            stage.compute.indexOf(`fn ${stage.plan.stageFunction.name}(`),
        ),
        /viewProjection/,
    );
});

test("a cull entry over SDL_GPU's compute sampler slots is refused", () => {
    const samplers = Array.from({ length: 17 }, (_, index) => `field${index}`);
    const sum = samplers
        .map(
            (name) =>
                `textureSampleLevel(${name}, ${name}Sampler, input.world3.xz, 0.0).r`,
        )
        .join(" + ");
    assert.match(
        refusal({
            body: `
    let height = ${sum};
    out.position = shaderSystem.viewProjection * vec4<f32>(input.world3.xyz + input.position * height, 1.0);
    out.uv = input.uv;`,
            samplers,
        }),
        /17 samplers; a compute stage binds at most 16/,
    );
});

class MemoryGeneratedTree extends GeneratedTree {
    readonly files = new Map<string, string>();
    constructor() {
        super(resolve("artifacts/shader-instance-stage"));
    }
    override write(path: string, data: string | Uint8Array): boolean {
        this.files.set(
            path,
            typeof data === "string"
                ? data
                : Buffer.from(data).toString("utf8"),
        );
        return true;
    }
}

test("emits instance-stage shaders and table entries only when mesh:thin-instance-gpu-culling is reached", async () => {
    const program = reachedFixtureProgram(
        source({ body: instanceWork + vertexWork }),
    );
    const shaderPrograms = [program];

    const thinInstanceCullShaders = await composeThinInstanceCullShaders();
    const lowerer = new RendererLowerer(new LoweringContext(), {
        instanceCull: thinInstanceCullShaders,
    });
    const withoutCullingShaders = lowerer.lowerShaders({
        shaderPrograms,
        idDiagnostics: false,
        geometryOutputTasks: [],
    });
    assert.equal(
        withoutCullingShaders.some((s) => s.output.includes(".staged.vert")),
        false,
    );
    assert.equal(
        withoutCullingShaders.some((s) => s.output.includes(".inst.comp")),
        false,
    );
    const withCullingShaders = lowerer.lowerShaders({
        shaderPrograms,
        idDiagnostics: false,
        geometryOutputTasks: [],
        thinInstanceGpuCulling: true,
    });
    assert.equal(
        withCullingShaders.some(
            (s) =>
                s.output ===
                "upstream/shaders/instance-stage-fixture.staged.vert.native.wgsl",
        ),
        true,
    );
    assert.equal(
        withCullingShaders.some(
            (s) =>
                s.output ===
                "upstream/shaders/instance-stage-fixture.inst.comp.native.wgsl",
        ),
        true,
    );

    const withoutCullingTree = new MemoryGeneratedTree();
    emitUpstreamGenerated(
        withoutCullingTree.root,
        ["renderer:scene"],
        { ...DEFAULT_UPSTREAM_EMIT_OPTIONS, shaderPrograms },
        withoutCullingTree,
    );
    assert.equal(
        withoutCullingTree.files.has(
            "upstream/shaders/instance-stage-fixture.vert.native.wgsl",
        ),
        true,
    );
    assert.equal(
        [...withoutCullingTree.files.keys()].some(
            (path) =>
                path.includes(".staged.vert") || path.includes(".inst.comp"),
        ),
        false,
    );
    const planWithoutCulling = withoutCullingTree.files.get(
        "upstream/src/renderer_plan.cpp",
    );
    assert.ok(planWithoutCulling);
    assert.doesNotMatch(planWithoutCulling, /ShaderInstanceStageInfo\{/);

    const withCullingTree = new MemoryGeneratedTree();
    emitUpstreamGenerated(
        withCullingTree.root,
        ["renderer:scene", "mesh:thin-instance-gpu-culling"],
        {
            ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
            shaderPrograms,
            thinInstanceCullShaders,
        },
        withCullingTree,
    );
    assert.equal(
        withCullingTree.files.has(
            "upstream/shaders/instance-stage-fixture.staged.vert.native.wgsl",
        ),
        true,
    );
    assert.equal(
        withCullingTree.files.has(
            "upstream/shaders/instance-stage-fixture.inst.comp.native.wgsl",
        ),
        true,
    );
    const planWithCulling = withCullingTree.files.get(
        "upstream/src/renderer_plan.cpp",
    );
    assert.ok(planWithCulling);
    assert.match(planWithCulling, /ShaderInstanceStageInfo\{/);
});

test("composes instance stages over compact()-delegated cull modules with and without colors", () => {
    const compactNoColor = `
struct CullParams { planes: array<vec4<f32>, 6>, meshWorld: mat4x4<f32>, localSphere: vec4<f32>, count: u32, boundsPad: f32, vat: u32 };
@group(0) @binding(0) var<storage, read> srcMatrices: array<mat4x4<f32>>;
@group(0) @binding(1) var<storage, read_write> dstMatrices: array<mat4x4<f32>>;
@group(0) @binding(2) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(3) var<uniform> params: CullParams;
fn visible(world: mat4x4<f32>) -> bool { return true; }
fn compact(i: u32) -> u32 {
    var instance = srcMatrices[i];
    var world: mat4x4<f32>;
    if (params.vat != 0u) { world = instance * params.meshWorld; } else { world = params.meshWorld * instance; }
    if (!visible(world)) { return 0xffffffffu; }
    let outIndex = atomicAdd(&args[1], 1u);
    if (params.vat != 0u) { instance[0][3] = f32(i + 1u); }
    dstMatrices[outIndex] = instance;
    return outIndex;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.count) { return; }
    compact(i);
}
`;
    const compactColor = `${compactNoColor}
@group(0) @binding(4) var<storage, read> srcColors: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> dstColors: array<vec4<f32>>;
@compute @workgroup_size(64) fn mainColor(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.count) { return; }
    let outIndex = compact(i);
    if (outIndex != 0xffffffffu) { dstColors[outIndex] = srcColors[i]; }
}
`;
    for (const colors of [false, true]) {
        const result = emitNativeInstanceStage(
            lowerWgslShaderProgram(
                source({ body: instanceWork + vertexWork, colors }),
            ),
            true,
            (hasColors) => (hasColors ? compactColor : compactNoColor),
        );
        if ("refusal" in result) assert.fail(`refused: ${result.refusal}`);
        assert.equal(result.colors, colors);
        assert.doesNotMatch(result.compute, /fn compact\(/);
        assert.match(result.compute, /dstMatrices\[outIndex\] = instance;/);
        if (colors) {
            assert.match(
                result.compute,
                /dstColors\[outIndex\] = srcColors\[i\];/,
            );
        }
    }
});

test("renames a compact() helper parameter through loops unless a helper local would capture it", () => {
    const compactWithLoop = (counter: string) => `
struct CullParams { planes: array<vec4<f32>, 6>, meshWorld: mat4x4<f32>, localSphere: vec4<f32>, count: u32, boundsPad: f32, vat: u32 };
@group(0) @binding(0) var<storage, read> srcMatrices: array<mat4x4<f32>>;
@group(0) @binding(1) var<storage, read_write> dstMatrices: array<mat4x4<f32>>;
@group(0) @binding(2) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(3) var<uniform> params: CullParams;
fn compact(idx: u32) -> u32 {
    var instance = srcMatrices[idx];
    for (var ${counter} = 0u; ${counter} < 1u; ${counter} = ${counter} + 1u) {
        instance[0][0] = instance[0][0] + f32(idx);
    }
    let outIndex = atomicAdd(&args[1], 1u);
    dstMatrices[outIndex] = instance;
    return outIndex;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.count) { return; }
    compact(i);
}
`;
    const stage = (counter: string) =>
        emitNativeInstanceStage(
            lowerWgslShaderProgram(
                source({ body: instanceWork + vertexWork, colors: false }),
            ),
            true,
            () => compactWithLoop(counter),
        );
    const renamed = stage("k");
    if ("refusal" in renamed) assert.fail(`refused: ${renamed.refusal}`);
    assert.doesNotMatch(renamed.compute, /fn compact\(|\bidx\b/);
    assert.match(renamed.compute, /srcMatrices\[i\]/);
    assert.match(renamed.compute, /f32\(i\)/);
    // The entry's instance index is `i`: a helper loop over its own `i`
    // would read that counter where the helper read its parameter.
    assert.ok("refusal" in stage("i"));
});
