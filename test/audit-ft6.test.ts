import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { GltfGeometryPacker } from "../src/gltf-mesh-geometry.js";
import {
    packageMeshDeformation,
    readMeshDeformation,
    type RecordedMeshDeformation,
} from "../src/gltf-mesh-deformation.js";
import { GPU_VERTEX_ATTRIBUTES } from "../src/gpu-vertex-attributes.js";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerDeformedVertex } from "../src/lowering/deformed-vertex.js";
import { GltfLowerer } from "../src/lowering/gltf-lowerer.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import { RecordedBuffer, RecordedTexture } from "../src/recording-device.js";
import { diagnosticVertexWgsl } from "../src/shader-builtins-standard.js";
import {
    lowerWgslShaderProgram,
    readsSkinningAttributes,
} from "../src/shader-ir.js";
import { emitNativeWgslProgram } from "../src/shader-wgsl-emitter.js";
import { findRepositoryRoot } from "../src/upstream-source.js";

const root = findRepositoryRoot();
const readRepo = (relativePath: string): string =>
    readFileSync(join(root, relativePath), "utf8");

function makeBuffer(data: ArrayBufferView, label: string): RecordedBuffer {
    const buffer = new RecordedBuffer(
        { label, size: data.byteLength, usage: 0, mappedAtCreation: true },
        "audit-ft6",
    );
    new Uint8Array(buffer.getMappedRange()).set(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    );
    buffer.unmap();
    return buffer;
}

function makeSkeletonFixture(options: {
    vertexCount: number;
    boneCount: number;
    includeSecondPair: boolean;
    mismatchedSecondPair?: boolean;
}): RecordedMeshDeformation {
    const { vertexCount, boneCount } = options;
    const joints = new Uint32Array(vertexCount * 4);
    const weights = new Float32Array(vertexCount * 4);
    for (let v = 0; v < vertexCount; v++) {
        joints.set([0, 1, 2, 3], v * 4);
        weights.set([0.25, 0.2, 0.15, 0.1], v * 4);
    }
    const joints1 = new Uint32Array(vertexCount * 4);
    const weights1 = new Float32Array(vertexCount * 4);
    for (let v = 0; v < vertexCount; v++) {
        joints1.set([4, 5, 6, 7], v * 4);
        weights1.set([0.1, 0.08, 0.07, 0.05], v * 4);
    }
    const boneMatrices = new Float32Array(boneCount * 16);
    for (let b = 0; b < boneCount; b++) {
        boneMatrices[b * 16 + 0] = 1;
        boneMatrices[b * 16 + 5] = 1;
        boneMatrices[b * 16 + 10] = 1;
        boneMatrices[b * 16 + 15] = 1;
    }
    const boneTexture = new RecordedTexture({
        label: "boneTexture",
        size: { width: boneCount * 4, height: 1, depthOrArrayLayers: 1 },
        format: "rgba32float",
        usage: 0,
    });
    boneTexture.uploads.push({
        kind: "write",
        mipLevel: 0,
        origin: { x: 0, y: 0, z: 0 },
        size: { width: boneCount * 4, height: 1, depthOrArrayLayers: 1 },
        layout: { bytesPerRow: boneCount * 64, offset: 0 },
        bytes: new Uint8Array(
            boneMatrices.buffer.slice(0),
            0,
            boneMatrices.byteLength,
        ),
    });
    return {
        skeleton: {
            jointsBuffer: makeBuffer(joints, "joints"),
            weightsBuffer: makeBuffer(weights, "weights"),
            joints1Buffer:
                options.includeSecondPair || options.mismatchedSecondPair
                    ? makeBuffer(joints1, "joints1")
                    : null,
            weights1Buffer: options.includeSecondPair
                ? makeBuffer(weights1, "weights1")
                : null,
            boneCount,
            boneMatrices,
            boneTexture,
        },
    };
}

test("FT-6: ModelVertex, GpuVertex, and DeformationUniforms layouts carry 8-influence integer skinning and retire legacy morph/uniform slots", () => {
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

test("FT-6: packageMeshDeformation and readMeshDeformation round-trip JOINTS_1/WEIGHTS_1 and reject half pairs", () => {
    const packer = new GltfGeometryPacker(
        { accessors: [], bufferViews: [] },
        new DataView(new ArrayBuffer(0)),
    );
    const eight = packageMeshDeformation(
        makeSkeletonFixture({
            vertexCount: 3,
            boneCount: 8,
            includeSecondPair: true,
        }),
        3,
        0,
        packer,
    );
    assert.ok(eight.skin);
    assert.equal(typeof eight.skin.joints1, "number");
    assert.equal(typeof eight.skin.weights1, "number");

    const parsedEight = readMeshDeformation(
        { skin: eight.skin },
        packer.accessors.length,
        1,
    );
    assert.deepEqual(parsedEight.skin, eight.skin);

    const four = packageMeshDeformation(
        makeSkeletonFixture({
            vertexCount: 3,
            boneCount: 8,
            includeSecondPair: false,
        }),
        3,
        0,
        packer,
    );
    assert.ok(four.skin);
    assert.equal(four.skin.joints1, undefined);
    assert.equal(four.skin.weights1, undefined);
    const parsedFour = readMeshDeformation(
        { skin: four.skin },
        packer.accessors.length,
        1,
    );
    assert.equal(parsedFour.skin?.joints1, undefined);
    assert.equal(parsedFour.skin?.weights1, undefined);

    assert.throws(
        () =>
            packageMeshDeformation(
                makeSkeletonFixture({
                    vertexCount: 3,
                    boneCount: 8,
                    includeSecondPair: false,
                    mismatchedSecondPair: true,
                }),
                3,
                0,
                packer,
            ),
        /second skin influence pair/,
    );
    assert.throws(
        () =>
            readMeshDeformation(
                {
                    skin: {
                        index: 0,
                        joints: 0,
                        weights: 1,
                        joints1: 2,
                        boneCount: 8,
                        matrices: 4,
                    },
                },
                packer.accessors.length,
                1,
            ),
        /Invalid packaged glTF skeleton/,
    );
});

test("FT-6: gltf-loader-cpp decodes JOINTS_1/WEIGHTS_1 without a 64-bone cap and deformed-vertex skins all 8 influences", () => {
    const context = new LoweringContext();
    const loaderSource = new GltfLowerer(context).lowerLoaderAdapter().source;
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

test("FT-6: GPU_VERTEX_ATTRIBUTES and shader IR expose native uint4 joints/joints1 and float4 weights/weights1", () => {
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

test("FT-6: diagnostic.vert.native.wgsl replaces pbr.vert.native.wgsl, is gated on idDiagnostics, and binds native storage bones + 8-influence attributes in both PALs", () => {
    const lowerer = new RendererLowerer(new LoweringContext());
    const withoutDiagnostics = lowerer.lowerShaders({
        shaderPrograms: [],
        idDiagnostics: false,
        geometryOutputTasks: [],
    });
    assert.equal(
        withoutDiagnostics.some((f) =>
            f.output.includes("pbr.vert.native.wgsl"),
        ),
        false,
    );
    assert.equal(
        withoutDiagnostics.some((f) =>
            f.output.includes("diagnostic.vert.native.wgsl"),
        ),
        false,
    );

    const withDiagnostics = lowerer.lowerShaders({
        shaderPrograms: [],
        idDiagnostics: true,
        geometryOutputTasks: [],
        gpuDeformation: true,
        morphStorage: true,
    });
    assert.equal(
        withDiagnostics.some((f) => f.output.includes("pbr.vert.native.wgsl")),
        false,
    );
    assert.equal(
        withDiagnostics.some(
            (f) => f.output === "upstream/shaders/diagnostic.vert.native.wgsl",
        ),
        true,
    );

    const wgsl = diagnosticVertexWgsl(true, false, true);
    assert.match(
        wgsl,
        /@group\(0\)\s+@binding\(0\)\s+var<storage,\s*read>\s+boneMatrices:\s+array<mat4x4<f32>>;/,
    );
    assert.match(wgsl, /@location\(8\)\s+joints:\s+vec4<u32>/);
    assert.match(wgsl, /@location\(9\)\s+weights:\s+vec4<f32>/);
    assert.match(wgsl, /@location\(10\)\s+joints1:\s+vec4<u32>/);
    assert.match(wgsl, /@location\(11\)\s+weights1:\s+vec4<f32>/);
    assert.doesNotMatch(wgsl, /morphPosition0|morphNormal0|morphTangent0/);

    const dawnScene = readRepo("native/src/pal_dawn_scene.hpp");
    const dawnCpp = readRepo("native/src/pal_dawn.cpp");
    const sdlCpp = readRepo("native/src/pal_sdl_gpu.cpp");
    assert.match(dawnScene, /"diagnostic\.vert"/);
    assert.match(dawnCpp, /"diagnostic\.vert"/);
    assert.match(sdlCpp, /"diagnostic\.vert"/);
    assert.doesNotMatch(dawnScene, /"pbr\.vert"/);
    assert.doesNotMatch(dawnCpp, /"pbr\.vert"/);
    assert.doesNotMatch(sdlCpp, /"pbr\.vert"/);
    assert.match(dawnCpp, /joint_indices1/);
    assert.match(dawnCpp, /weights1/);
    assert.match(sdlCpp, /joint_indices1/);
    assert.match(sdlCpp, /weights1/);
});
