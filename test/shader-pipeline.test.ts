import assert from "node:assert/strict";
import test from "node:test";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import { emitNativeWgslProgram } from "../src/shader-wgsl-emitter.js";
import { shaderUniformValueLayout } from "../src/shader-material-programs.js";
import { fixtureShaderProgram as predeclaredProgram } from "./shader-program-fixtures.js";
import {
    blitFragmentWgsl,
    blitVertexWgsl,
    depthOnlyFragmentWgsl,
    diagnosticClusterFragmentWgsl,
    diagnosticIdFragmentWgsl,
} from "../src/shader-builtins-utility.js";
import { diagnosticVertexWgsl } from "../src/shader-builtins-standard.js";

test("lowers reached alpha-card WGSL through typed reflection", () => {
    const program = lowerWgslShaderProgram(predeclaredProgram("alpha-card"));
    assert.deepEqual(program.reflection.attributes, [
        { name: "position", location: 0, type: "vec3<f32>" },
    ]);
    assert.deepEqual(
        program.reflection.uniformBlocks.map(
            ({ stage, space, size, members }) => ({
                stage,
                space,
                size,
                members: members.map(
                    ({ name, offset, size: memberSize, components }) => ({
                        name,
                        offset,
                        size: memberSize,
                        components,
                    }),
                ),
            }),
        ),
        [
            {
                stage: "vertex",
                space: 1,
                size: 16,
                members: [
                    { name: "center", offset: 0, size: 8, components: "xy" },
                    { name: "angle", offset: 8, size: 4, components: "z" },
                    { name: "depth", offset: 12, size: 4, components: "w" },
                ],
            },
            {
                stage: "fragment",
                space: 3,
                size: 16,
                members: [
                    { name: "color", offset: 0, size: 12, components: "xyz" },
                    { name: "opacity", offset: 12, size: 4, components: "w" },
                ],
            },
        ],
    );
    const vertex = emitNativeWgslProgram(program, "vertex");
    const fragment = emitNativeWgslProgram(program, "fragment");
    assert.match(vertex, /@group\(1\) @binding\(0\)/);
    assert.match(vertex, /shaderUniforms\.center/);
    // The scene's own clip-space depth reaches the stage verbatim: the
    // renderer shares the pin's convention, so there is nothing to correct.
    assert.match(
        vertex,
        /out\.position = vec4<f32>\([\s\S]*shaderUniforms\.depth, 1\.0\)/,
    );
    assert.match(fragment, /@group\(3\) @binding\(0\)/);
    assert.match(fragment, /shaderUniforms\.opacity/);
});

test("lowers matrix, varying, branch, and discard WGSL nodes", () => {
    const program = lowerWgslShaderProgram(
        predeclaredProgram("circular-cutout"),
    );
    assert.deepEqual(
        program.reflection.varyings.map(({ name, type, attribute }) => ({
            name,
            type,
            attribute,
        })),
        [
            {
                name: "position",
                type: "vec4<f32>",
                attribute: { kind: "builtin", value: "position" },
            },
            {
                name: "uv",
                type: "vec2<f32>",
                attribute: { kind: "location", value: 0 },
            },
        ],
    );
    assert.deepEqual(
        program.reflection.uniformBlocks.map(
            ({ stage, space, size, systemMatrices }) => ({
                stage,
                space,
                size,
                systemMatrices,
            }),
        ),
        [
            {
                stage: "vertex",
                space: 1,
                size: 64,
                // One matrix, four vec4 slots at the head of the block.
                systemMatrices: ["worldViewProjection"],
            },
        ],
    );
    const vertex = emitNativeWgslProgram(program, "vertex");
    const fragment = emitNativeWgslProgram(program, "fragment");
    assert.match(vertex, /@location\(3\) uv: vec2<f32>/);
    assert.match(vertex, /shaderSystem\.worldViewProjection \* vec4<f32>/);
    assert.match(
        fragment,
        /distance\(input\.uv, vec2<f32>\(0\.5, 0\.5\)\) < 0\.18/,
    );
    assert.match(fragment, /\sdiscard;/);
});

test("declares a program's resources with the types the pin's prelude gives them", () => {
    const vertex = "@vertex fn mainVertex() -> @builtin(position) vec4<f32> {";
    const program = lowerWgslShaderProgram({
        ...predeclaredProgram("circular-cutout"),
        vertexSource: `${vertex}
    return vec4<f32>(0.0);
}`,
        fragmentSource: `@fragment fn mainFragment() -> @location(0) vec4<f32> {
    return vec4<f32>(LIMIT);
}`,
        samplerDeclarations: [
            {
                name: "layers",
                sampleType: "float",
                viewDimension: "2d-array",
                comparison: false,
            },
            {
                name: "shadow",
                sampleType: "depth",
                viewDimension: "2d-array",
                comparison: true,
            },
        ],
        externalTextures: ["video"],
        storageBuffers: [{ name: "rows", type: "array<vec4<f32>>" }],
        defines: [
            { name: "ENABLED", value: true },
            { name: "LIMIT", value: 2 },
        ],
        useThinInstances: true,
        useThinInstanceColors: true,
    });
    assert.deepEqual(program.prelude.textures, [
        {
            name: "layers",
            textureType: "texture_2d_array<f32>",
            samplerType: "sampler",
        },
        {
            name: "shadow",
            textureType: "texture_depth_2d_array",
            samplerType: "sampler_comparison",
        },
        {
            name: "video",
            textureType: "texture_external",
            samplerType: "sampler",
        },
    ]);
    assert.deepEqual(
        program.reflection.attributes.map(
            ({ name, location, type }) => `${location} ${name}: ${type}`,
        ),
        [
            "0 position: vec3<f32>",
            "3 uv: vec2<f32>",
            "16 world0: vec4<f32>",
            "17 world1: vec4<f32>",
            "18 world2: vec4<f32>",
            "19 world3: vec4<f32>",
            "20 instanceColor: vec4<f32>",
        ],
    );
    const fragment = emitNativeWgslProgram(program, "fragment");
    assert.match(fragment, /const ENABLED:bool = true;const LIMIT:f32 = 2\.0;/);
    // The baked video frame binds as a plain texture.
    assert.match(fragment, /var video: texture_2d<f32>;/);
});

test("refuses a uniform the native stages cannot fill", () => {
    const layout = (uniform: string) => () =>
        shaderUniformValueLayout([uniform]);
    assert.throws(layout("count:u32"), /'count:u32' has a type with no native/);
    assert.throws(
        layout("alphaCutoff:f32"),
        /declares the system uniform 'alphaCutoff' with its own type or default/,
    );
    assert.equal(shaderUniformValueLayout(["world"]).size, 0);
    assert.throws(
        () =>
            lowerWgslShaderProgram({
                ...predeclaredProgram("circular-cutout"),
                uniforms: ["worldViewProjection", "alphaCutoff"],
            }),
        /Shader system uniform 'alphaCutoff' is not lowered/,
    );
});

test("generates Tint utility WGSL entry points and bindings", () => {
    // The pin's copy-task blit: its vertex stage alone, its sampler pair
    // re-homed to the native fragment-resource group.
    assert.match(blitVertexWgsl(), /@builtin\(vertex_index\)/);
    assert.match(blitVertexWgsl(), /fn mainVertex\(/);
    assert.doesNotMatch(blitVertexWgsl(), /@group/);
    assert.match(
        blitFragmentWgsl(),
        /@group\(2\) @binding\(1\) var s: sampler/,
    );
    assert.match(blitFragmentWgsl(), /textureSampleLevel\(t, s, v\.u, 0\.0\)/);
    assert.match(depthOnlyFragmentWgsl(), /@fragment\s+fn mainFragment\(\)/);
    assert.match(diagnosticIdFragmentWgsl(), /@group\(3\) @binding\(0\)/);
    assert.match(diagnosticIdFragmentWgsl(), /textureSample/);
    assert.match(
        diagnosticClusterFragmentWgsl(),
        /@builtin\(primitive_index\)/,
    );
    assert.match(diagnosticClusterFragmentWgsl(), /clusterId >> 16u/);
});

test("generates the diagnostic Tint vertex interface", () => {
    const staticVertex = diagnosticVertexWgsl();
    const vertex = diagnosticVertexWgsl(true);
    const morphedVertex = diagnosticVertexWgsl(true, false, true);
    const instancedVertex = diagnosticVertexWgsl(false, true);
    const deformedInstancedVertex = diagnosticVertexWgsl(true, true);
    assert.doesNotMatch(staticVertex, /DeformationUniforms/);
    assert.doesNotMatch(staticVertex, /@location\(8\) joints/);
    assert.match(vertex, /@location\(6\) color: vec4<f32>/);
    assert.match(vertex, /@location\(5\) uv2: vec2<f32>/);
    assert.match(vertex, /@location\(8\) joints: vec4<u32>/);
    assert.match(vertex, /@location\(9\) weights: vec4<f32>/);
    assert.match(vertex, /@location\(10\) joints1: vec4<u32>/);
    assert.match(vertex, /@location\(11\) weights1: vec4<f32>/);
    assert.match(
        vertex,
        /uniforms\.viewProjection \* \(finalWorld \* vec4<f32>/,
    );
    assert.match(vertex, /output\.worldPosition = worldPosition/);
    assert.match(
        vertex,
        /@group\(0\) @binding\(0\) var<storage, read> boneMatrices: array<mat4x4<f32>>;/,
    );
    assert.doesNotMatch(vertex, /morphPosition0|morphTangent1|morphDeltas/);
    assert.match(
        morphedVertex,
        /@group\(0\) @binding\(1\) var<storage, read> morphDeltas: morphDeltasUniforms;/,
    );
    assert.match(
        morphedVertex,
        /@group\(0\) @binding\(2\) var<storage, read> morph: morphUniforms;/,
    );
    assert.match(staticVertex, /@binding\(1\) var<uniform> mesh: MeshUniforms/);
    assert.match(
        staticVertex,
        /var finalWorld = mesh\.world;[\s\S]*\(finalWorld \* vec4<f32>\(worldPosition, 1\.0\)\)/,
    );
    assert.match(
        instancedVertex,
        /@binding\(1\) var<uniform> mesh: MeshUniforms/,
    );
    assert.match(instancedVertex, /mesh\.world \* instanceWorld/);
    assert.match(
        deformedInstancedVertex,
        /@binding\(2\) var<uniform> mesh: MeshUniforms/,
    );
});

test("places stage storage buffers in SDL resource groups after samplers", () => {
    const program = lowerWgslShaderProgram({
        name: "stage-storage",
        vertexSource: `fn vertexOffset() -> vec3<f32> {
    return vertexData[0u].xyz;
}
struct VertexOutput {
    @builtin(position) position: vec4<f32>,
};
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.position = vec4<f32>(input.position + vertexOffset(), 1.0);
    return out;
}`,
        fragmentSource: `fn fragmentColor() -> vec4<f32> {
    return fragmentData[0u];
}
@fragment fn mainFragment() -> @location(0) vec4<f32> {
    return fragmentColor();
}`,
        attributes: ["position"],
        uniforms: [],
        samplerDeclarations: [
            {
                name: "albedo",
                sampleType: "float",
                viewDimension: "2d",
                comparison: false,
            },
        ],
        storageBuffers: [
            { name: "vertexData", type: "array<vec4<f32>>" },
            { name: "fragmentData", type: "array<vec4<f32>>" },
        ],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: false,
        depthWrite: true,
    });

    const vertex = emitNativeWgslProgram(program, "vertex");
    const fragment = emitNativeWgslProgram(program, "fragment");
    assert.match(
        vertex,
        /@group\(0\) @binding\(2\) var<storage, read> vertexData/,
    );
    assert.doesNotMatch(vertex, /fragmentData/);
    assert.match(fragment, /@group\(2\) @binding\(0\) var albedo:/);
    assert.match(fragment, /@group\(2\) @binding\(1\) var albedoSampler:/);
    assert.match(
        fragment,
        /@group\(2\) @binding\(2\) var<storage, read> fragmentData/,
    );
    assert.doesNotMatch(fragment, /vertexData/);
});

test("packs several system matrices at the head of a stage block", () => {
    // The pin's own line material declares `world` + `viewProjection` and
    // reads both in its vertex stage (material/line/line-material.ts), so
    // the block head is two matrices rather than one and the custom
    // `lineColor` sits alone in the fragment block.
    const program = lowerWgslShaderProgram({
        name: "two-system-matrices",
        vertexSource: `struct VertexOutput {
    @builtin(position) position: vec4<f32>,
};

@vertex
fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    let finalWorld = shaderSystem.world;
    out.position = shaderSystem.viewProjection * finalWorld * vec4<f32>(input.position, 1.0);
    return out;
}`,
        fragmentSource: `struct VertexOutput {
    @builtin(position) position: vec4<f32>,
};

@fragment
fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    return shaderUniforms.lineColor;
}`,
        attributes: ["position"],
        uniforms: ["world", "viewProjection", "lineColor:vec4<f32>"],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: false,
        depthWrite: true,
    });
    assert.deepEqual(
        program.reflection.uniformBlocks.map(
            ({ stage, size, systemMatrices, members }) => ({
                stage,
                size,
                systemMatrices,
                members: members.map(({ name, offset }) => ({ name, offset })),
            }),
        ),
        [
            // Two matrices, declaration order, 128 bytes and no members.
            {
                stage: "vertex",
                size: 128,
                systemMatrices: ["world", "viewProjection"],
                members: [],
            },
            // The fragment stage reads neither matrix, so its block is the
            // custom uniform alone at offset zero.
            {
                stage: "fragment",
                size: 16,
                systemMatrices: [],
                members: [{ name: "lineColor", offset: 0 }],
            },
        ],
    );
    // The struct field names are the caller's, because the caller's own
    // WGSL is what reads them.
    const vertex = emitNativeWgslProgram(program, "vertex");
    assert.match(
        vertex,
        /struct ShaderSystemUniforms \{\s*\n\s*world: mat4x4<f32>,\s*\n\s*viewProjection: mat4x4<f32>,/,
    );
    assert.match(
        emitNativeWgslProgram(program, "fragment"),
        /lineColor: vec4<f32>/,
    );
});

test("packs camera position and custom values into one native stage block", () => {
    const program = lowerWgslShaderProgram({
        name: "sky-camera",
        vertexSource: `struct VertexOutput {
    @builtin(position) position: vec4<f32>,
};

@vertex
fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
    return out;
}`,
        fragmentSource: `struct VertexOutput {
    @builtin(position) position: vec4<f32>,
};

@fragment
fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let eye = shaderSystem.cameraPosition;
    return vec4<f32>(eye, shaderUniforms.sky.w);
}`,
        attributes: ["position"],
        uniforms: ["worldViewProjection", "cameraPosition", "sky:vec4<f32>"],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: false,
        depthWrite: true,
    });
    assert.deepEqual(
        program.reflection.uniformBlocks.map(
            ({ stage, size, systemMatrices, members }) => ({
                stage,
                size,
                systemMatrices,
                members: members.map(({ name, offset }) => ({ name, offset })),
            }),
        ),
        [
            {
                stage: "vertex",
                size: 64,
                systemMatrices: ["worldViewProjection"],
                members: [],
            },
            {
                stage: "fragment",
                size: 32,
                systemMatrices: ["cameraPosition"],
                members: [{ name: "sky", offset: 16 }],
            },
        ],
    );
    const fragment = emitNativeWgslProgram(program, "fragment");
    assert.match(fragment, /cameraPosition: vec3<f32>/);
    assert.match(fragment, /sky: vec4<f32>/);
    assert.match(fragment, /shaderUniforms\.cameraPosition/);
    assert.doesNotMatch(fragment, /shaderSystem\.cameraPosition/);
});

test("aligns a custom vec3 after a scalar in WGSL uniform storage", () => {
    const program = lowerWgslShaderProgram({
        name: "aligned-custom-uniforms",
        vertexSource: `struct VertexOutput {
            @builtin(position) position: vec4<f32>,
        };
        @vertex fn mainVertex(input: VertexInput) -> VertexOutput {
            var out: VertexOutput;
            out.position = vec4<f32>(input.position, 1.0);
            return out;
        }`,
        fragmentSource: `@fragment fn mainFragment() -> @location(0) vec4<f32> {
            return vec4<f32>(shaderUniforms.offset * shaderUniforms.scale + shaderUniforms.tint, shaderUniforms.radius);
        }`,
        attributes: ["position"],
        uniforms: [
            "scale:f32",
            "offset:vec3<f32>",
            "tint:vec3<f32>",
            "radius:f32",
        ],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: false,
        depthWrite: true,
    });

    const fragment = program.reflection.uniformBlocks.find(
        ({ stage }) => stage === "fragment",
    );
    assert.ok(fragment);
    assert.equal(fragment.size, 48);
    assert.deepEqual(
        fragment.members.map(({ name, offset }) => ({ name, offset })),
        [
            { name: "scale", offset: 0 },
            { name: "offset", offset: 16 },
            { name: "tint", offset: 32 },
            { name: "radius", offset: 44 },
        ],
    );
});
