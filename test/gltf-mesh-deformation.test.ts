import assert from "node:assert/strict";
import test from "node:test";
import { BinaryBuilder } from "../src/glb-binary-builder.js";
import { GLTF_MESH_PLAN } from "../src/gltf-document.js";
import { type JsonObject } from "../src/json-fields.js";
import {
    packageGltfMeshPlan,
    packagedGltfMeshPlan,
} from "../src/gltf-mesh-plan.js";
import { gltfRenderables } from "../src/pinned-material-arms.js";
import { LoweringContext } from "../src/lowering/context.js";
import { doctoredContext } from "./doctored-store.js";
import { readPackedGltfAttribute } from "./gltf-mesh-fixture.js";
import { GltfGeometryPacker } from "../src/gltf-mesh-geometry.js";
import {
    packageMeshDeformation,
    type RecordedMeshDeformation,
    readMeshDeformation,
} from "../src/gltf-mesh-deformation.js";
import { RecordedTexture, RecordedBuffer } from "../src/recording-device.js";

function fixture() {
    const binary = new BinaryBuilder(Buffer.alloc(0));
    const accessors: JsonObject[] = [],
        bufferViews: JsonObject[] = [];
    const append = (
        data: Float32Array | Uint8Array,
        type: string,
        normalized = false,
    ): number => {
        const components = type === "VEC3" ? 3 : 4;
        bufferViews.push({
            buffer: 0,
            byteOffset: binary.append(data),
            byteLength: data.byteLength,
        });
        accessors.push({
            bufferView: bufferViews.length - 1,
            componentType: data instanceof Float32Array ? 5126 : 5121,
            count: data.length / components,
            type,
            normalized,
        });
        return accessors.length - 1;
    };
    const positions = append(
        new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        "VEC3",
    );
    const joints = append(
        new Uint8Array([0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0]),
        "VEC4",
    );
    const weights = append(
        new Uint8Array([128, 127, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0]),
        "VEC4",
        true,
    );
    const deltas = append(
        new Float32Array([0, 0, 1, 0, 0, 2, 0, 0, 3]),
        "VEC3",
    );
    const normalDeltas = append(
        new Float32Array([1, 0, 0, 2, 0, 0, 3, 0, 0]),
        "VEC3",
    );
    const primitive: JsonObject = {
        attributes: {
            POSITION: positions,
            JOINTS_0: joints,
            WEIGHTS_0: weights,
        },
        targets: [{ POSITION: deltas }, { NORMAL: normalDeltas }],
    };
    const document: JsonObject = {
        asset: { version: "2.0" },
        buffers: [{ byteLength: binary.byteLength }],
        bufferViews,
        accessors,
        skins: [{ joints: [1, 2] }],
        nodes: [
            { mesh: 0, skin: 0, weights: [0.9, 0.8] },
            {},
            { translation: [0, 1, 0] },
        ],
        meshes: [{ primitives: [primitive], weights: [0.25] }],
        scenes: [{ nodes: [0, 1, 2] }],
    };
    const bytes = binary.build();
    return {
        document,
        primitive,
        bin: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    };
}

async function packaged(context?: LoweringContext) {
    const { document, bin } = fixture();
    const binary = await packageGltfMeshPlan(document, bin, context);
    return {
        document,
        binary,
        mesh: packagedGltfMeshPlan(document).meshes[0]!,
    };
}

test("source features construct joint weights, morph deltas and per-mesh default weights", async () => {
    const { document, binary, mesh } = await packaged();
    assert.equal(mesh.skin?.boneCount, 2);
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.skin.joints),
        [0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0],
    );
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.skin.weights),
        [128, 127, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0].map((value) =>
            Math.fround(value / 255),
        ),
    );
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.morph!.weights),
        [0.25, 0],
    );
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.morph!.positions[0]!),
        [0, 0, 1, 0, 0, 2, 0, 0, 3],
    );
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.morph!.positions[1]!),
        Array(9).fill(0),
    );
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.morph!.normals[0]!),
        Array(9).fill(0),
    );
    assert.deepEqual(
        readPackedGltfAttribute(document, binary, mesh.morph!.normals[1]!),
        [1, 0, 0, 2, 0, 0, 3, 0, 0],
    );
});

test("source discovery and per-mesh guards determine actual attachments and composition", async () => {
    const ordinary = await packaged();
    const filtered = await packaged(
        doctoredContext(
            "src/loader-gltf/load-gltf.ts",
            "_appendEnabledGltfFeatures(json, features);",
            "features.length = 0;",
        ),
    );
    assert.equal(filtered.mesh.skin, undefined);
    assert.equal(filtered.mesh.morph, undefined);
    assert.notEqual(
        (await gltfRenderables(ordinary.document))[0]!.features,
        (await gltfRenderables(filtered.document))[0]!.features,
    );
    const guarded = await packaged(
        doctoredContext(
            "src/loader-gltf/gltf-feature-skeleton.ts",
            "if (!joints || !weightsRaw)",
            "if (true)",
        ),
    );
    assert.equal(guarded.mesh.skin, undefined);
    assert.ok(guarded.mesh.morph);
});

test("source normalization and GPU constructor writes control packaged deformation data", async () => {
    const normalized = await packaged(
        doctoredContext(
            "src/loader-gltf/gltf-feature-skeleton.ts",
            "1 / 255",
            "1 / 128",
        ),
    );
    assert.equal(
        readPackedGltfAttribute(
            normalized.document,
            normalized.binary,
            normalized.mesh.skin!.weights,
        )[0],
        1,
    );
    const changed = await packaged(
        doctoredContext(
            "src/morph/create-morph-targets.ts",
            "deltaData[o + 2] = tgt.positions[v * 3 + 2]!;",
            "deltaData[o + 2] = tgt.positions[v * 3 + 2]! * 2;",
        ),
    );
    assert.deepEqual(
        readPackedGltfAttribute(
            changed.document,
            changed.binary,
            changed.mesh.morph!.positions[0]!,
        ),
        [0, 0, 2, 0, 0, 4, 0, 0, 6],
    );
    const weights = await packaged(
        doctoredContext(
            "src/morph/create-morph-targets.ts",
            "morphWeights?.[i] ?? 0",
            "morphWeights?.[i] ?? 0.5",
        ),
    );
    assert.deepEqual(
        readPackedGltfAttribute(
            weights.document,
            weights.binary,
            weights.mesh.morph!.weights,
        ),
        [0.25, 0.5],
    );
    const signed = await packaged(
        doctoredContext(
            "src/morph/create-morph-targets.ts",
            "morphWeights?.[i] ?? 0",
            "morphWeights?.[i] ?? -0",
        ),
    );
    assert.ok(
        Object.is(
            readPackedGltfAttribute(
                signed.document,
                signed.binary,
                signed.mesh.morph!.weights,
            )[1],
            -0,
        ),
    );
    await assert.rejects(
        packaged(
            doctoredContext(
                "src/morph/create-morph-targets.ts",
                "MORPH_FLOATS_PER_VERTEX = 6",
                "MORPH_FLOATS_PER_VERTEX = 7",
            ),
        ),
        /morph storage layout/,
    );
});

test("packaged deformation metadata rejects invalid resource indices and mismatched targets", async () => {
    const { document, mesh } = await packaged();
    const plan = packagedGltfMeshPlan(document);
    for (const value of [
        { ...mesh, skin: { ...mesh.skin, index: 99 } },
        { ...mesh, skin: { ...mesh.skin, weights: 999 } },
        { ...mesh, morph: { ...mesh.morph, positions: [] } },
        { ...mesh, morph: { ...mesh.morph, weights: 999 } },
    ])
        assert.throws(
            () =>
                packagedGltfMeshPlan({
                    ...document,
                    [GLTF_MESH_PLAN]: { ...plan, meshes: [value] },
                }),
            /Invalid packaged glTF/,
        );
});

function makeBuffer(data: ArrayBufferView, label: string): RecordedBuffer {
    const buffer = new RecordedBuffer(
        { label, size: data.byteLength, usage: 0, mappedAtCreation: true },
        "skeleton fixture",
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

test("a second skin influence pair round-trips through the package and a half pair refuses", () => {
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
