import assert from "node:assert/strict";
import test from "node:test";
import {
    lowerWgslShaderProgram,
    readsSkinningAttributes,
} from "../src/shader-ir.js";
import { emitNativeWgslProgram } from "../src/shader-wgsl-emitter.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findRepositoryRoot } from "../src/upstream-source.js";
import { LoweringContext } from "../src/lowering/context.js";
import { GltfLowerer } from "../src/lowering/gltf-lowerer.js";
import { lowerDeformedVertex } from "../src/lowering/deformed-vertex.js";
import { GPU_VERTEX_ATTRIBUTES } from "../src/gpu-vertex-attributes.js";
import { unitNativeSources } from "./unit-native-sources.js";

const program = (attributes: string[]) =>
    lowerWgslShaderProgram({
        name: "skinned",
        vertexSource: `struct VertexOutput{@builtin(position) position:vec4f};
fn bone(input: VertexInput) -> u32 { return input.joints.x + input.joints1.y; }
@vertex fn mainVertex(input:VertexInput)->VertexOutput{
    var out:VertexOutput;
    let w = input.weights.x + input.weights1.x;
    out.position = shaderSystem.worldViewProjection * vec4f(input.position * (w + f32(bone(input))), 1.0);
    return out;
}`,
        fragmentSource:
            "@fragment fn mainFragment()->@location(0) vec4f{return vec4f(1.0);}",
        attributes,
        uniforms: ["worldViewProjection"],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
    });

test("a shader material's skinning attributes read the deformation lanes as the pin types them", () => {
    const lowered = program([
        "position",
        "joints",
        "weights",
        "joints1",
        "weights1",
    ]);
    // GpuVertex carries native uint4 joints/joints1 and float4
    // weights/weights1 for full 8-influence skinning without float-to-u32
    // conversion or zeroing of the second influence pair.
    assert.deepEqual(
        lowered.reflection.attributes.map(({ name, location, type }) => [
            name,
            location,
            type,
        ]),
        [
            ["position", 0, "vec3<f32>"],
            ["joints", 8, "vec4<u32>"],
            ["weights", 9, "vec4<f32>"],
            ["joints1", 10, "vec4<u32>"],
            ["weights1", 11, "vec4<f32>"],
        ],
    );
    const wgsl = emitNativeWgslProgram(lowered, "vertex").replace(/\s+/g, "");
    // Both joint index pairs read directly as vec4<u32> and both weight pairs
    // read directly as vec4<f32>, in helpers taking the input too.
    assert.match(wgsl, /input\.joints\.x\+input\.joints1\.y/);
    assert.match(wgsl, /input\.weights\.x\+input\.weights1\.x/);
    assert.doesNotMatch(wgsl, /vec4<u32>\(input\.joints\)/);
    assert.doesNotMatch(wgsl, /vec4<u32>\(0u\)/);
});

const root = findRepositoryRoot();

const readRepo = (relativePath: string): string =>
    readFileSync(join(root, relativePath), "utf8");

test("the vertex layouts carry eight integer skinning influences", () => {
    const runtimeHeader = readRepo("native/include/bblite/runtime.hpp");
    assert.match(
        runtimeHeader,
        /std::array<std::uint16_t,\s*4>\s+joints1\{\};/,
    );
    assert.match(runtimeHeader, /Vec4\s+weights1\{\};/);

    const gpuVertexHeader = readRepo("native/src/pal_gpu_vertex.hpp");
    assert.match(gpuVertexHeader, /std::uint32_t\s+joint_indices\[4\]/);
    assert.match(gpuVertexHeader, /float\s+weights\[4\]/);
    assert.match(gpuVertexHeader, /std::uint32_t\s+joint_indices1\[4\]/);
    assert.match(gpuVertexHeader, /float\s+weights1\[4\]/);
    assert.match(
        gpuVertexHeader,
        /static_assert\(sizeof\(GpuVertex\)\s*==\s*136\)/,
    );
    assert.match(
        gpuVertexHeader,
        /static_assert\(sizeof\(GpuVertex\)\s*==\s*72\)/,
    );
    assert.doesNotMatch(gpuVertexHeader, /float\s+joints\[4\]/);
    assert.doesNotMatch(gpuVertexHeader, /morph_position_0/);
    assert.doesNotMatch(gpuVertexHeader, /morph_normal_0/);
    assert.doesNotMatch(gpuVertexHeader, /morph_tangent_0/);
    assert.doesNotMatch(gpuVertexHeader, /bone_matrices\[64\]/);
    assert.doesNotMatch(gpuVertexHeader, /morph_weights\[4\]/);

    const sharedSource = readRepo("native/src/pal_gpu_shared.cpp");
    assert.match(
        sharedSource,
        /name == "joints"[\s\S]*?uint4[\s\S]*?offsetof\(GpuVertex,\s*joint_indices\)/,
    );
    assert.match(
        sharedSource,
        /name == "joints1"[\s\S]*?uint4[\s\S]*?offsetof\(GpuVertex,\s*joint_indices1\)/,
    );
    assert.match(
        sharedSource,
        /name == "weights1"[\s\S]*?float4[\s\S]*?offsetof\(GpuVertex,\s*weights1\)/,
    );
    assert.doesNotMatch(sharedSource, /morph_position_0/);
});

test("the loader decodes and the deformed vertex skins all eight influences, with no bone cap", () => {
    const context = new LoweringContext();
    const loader = new GltfLowerer(context).lowerLoaderAdapter().source;
    const loaderSource = loader + unitNativeSources(loader);
    assert.match(loaderSource, /optional\(skin_object,\s*"joints1"\)/);
    assert.match(loaderSource, /optional\(skin_object,\s*"weights1"\)/);
    assert.match(loaderSource, /vertex\.joints1\b/);
    assert.match(loaderSource, /vertex\.weights1\b/);
    assert.doesNotMatch(loaderSource, /DEFORMATION_BONE_SLOTS|exceeds the 64/);

    const deformedVertexCpp = lowerDeformedVertex(context);
    assert.match(deformedVertexCpp, /skin_joint1/);
    assert.match(deformedVertexCpp, /skin_weight1/);
    assert.match(deformedVertexCpp, /vertices\[index \/ 4u\]\.joints1/);
    assert.match(deformedVertexCpp, /vertices\[index \/ 4u\]\.weights1/);
});

test("shader programs read joints as uint4 and weights as float4 in both influence pairs", () => {
    assert.deepEqual(GPU_VERTEX_ATTRIBUTES.joints, {
        location: 8,
        type: "vec4<u32>",
    });
    assert.deepEqual(GPU_VERTEX_ATTRIBUTES.weights, {
        location: 9,
        type: "vec4<f32>",
    });
    assert.deepEqual(GPU_VERTEX_ATTRIBUTES.joints1, {
        location: 10,
        type: "vec4<u32>",
    });
    assert.deepEqual(GPU_VERTEX_ATTRIBUTES.weights1, {
        location: 11,
        type: "vec4<f32>",
    });

    assert.equal(readsSkinningAttributes(["position", "joints"]), true);
    assert.equal(readsSkinningAttributes(["position", "weights"]), true);
    assert.equal(readsSkinningAttributes(["position", "joints1"]), true);
    assert.equal(readsSkinningAttributes(["position", "weights1"]), true);
    assert.equal(readsSkinningAttributes(["position", "normal", "uv"]), false);

    const program = lowerWgslShaderProgram({
        name: "skin8_probe",
        attributes: ["position", "joints", "weights", "joints1", "weights1"],
        uniforms: ["worldViewProjection"],
        samplers: [],
        needAlphaBlending: false,
        needAlphaTesting: false,
        backFaceCulling: true,
        depthWrite: true,
        vertexSource: `
            struct VertexOutput {
                @builtin(position) position: vec4<f32>,
                @location(0) color: vec4<f32>,
            };
            @vertex
            fn main(input: VertexInput) -> VertexOutput {
                var out: VertexOutput;
                let j0 = f32(input.joints.x + input.joints1.w);
                let w = input.weights.x + input.weights1.w;
                out.position = uniforms.worldViewProjection * vec4<f32>(input.position, 1.0);
                out.color = vec4<f32>(j0, w, 0.0, 1.0);
                return out;
            }
        `,
        fragmentSource: `
            struct FragmentInput {
                @location(0) color: vec4<f32>,
            };
            @fragment
            fn main(input: FragmentInput) -> @location(0) vec4<f32> {
                return input.color;
            }
        `,
    });
    const wgsl = emitNativeWgslProgram(program, "vertex");
    assert.match(wgsl, /@location\(8\)\s+joints:\s+vec4<u32>/);
    assert.match(wgsl, /@location\(9\)\s+weights:\s+vec4<f32>/);
    assert.match(wgsl, /@location\(10\)\s+joints1:\s+vec4<u32>/);
    assert.match(wgsl, /@location\(11\)\s+weights1:\s+vec4<f32>/);
    assert.match(wgsl, /input\.joints\.x \+ input\.joints1\.w/);
    assert.match(wgsl, /input\.weights\.x \+ input\.weights1\.w/);
    assert.doesNotMatch(wgsl, /vec4<u32>\(input\.joints\)/);
});
