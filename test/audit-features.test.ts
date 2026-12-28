import assert from "node:assert/strict";
import test from "node:test";
import { specializeGltf } from "../src/asset-specializer.js";
import { CUBE_FACE_SUFFIXES } from "../src/cube-face-suffixes.js";
import { GLTF_MESH_PLAN } from "../src/gltf-document.js";
import { packageGltfLoadPlan } from "../src/gltf-load-plan.js";
import {
    gltfFeatureModules,
    pinnedGltfFeatureId,
} from "../src/gltf-mesh-plan.js";
import type { JsonObject } from "../src/json-fields.js";
import { LoweringContext } from "../src/lowering/context.js";
import { babylonLoaderCpp } from "../src/lowering/templates/babylon-loader-cpp.js";
import { buildGlb, readGlbFixture } from "./glb-fixture.js";

function materialPointerDocument(planFeatures: string[]): JsonObject {
    return {
        asset: { version: "2.0" },
        materials: [{}],
        animations: [
            {
                channels: [
                    {
                        sampler: 0,
                        target: {
                            path: "pointer",
                            extensions: {
                                KHR_animation_pointer: {
                                    pointer:
                                        "/materials/0/pbrMetallicRoughness/baseColorFactor",
                                },
                            },
                        },
                    },
                ],
                samplers: [],
            },
        ],
        [GLTF_MESH_PLAN]: {
            features: planFeatures,
            eightInfluenceSkinning: false,
            cores: [0],
            materials: [0],
            baseColorDefinitions: [0],
            baseColorModule: false,
            nodeVisibility: [],
            sceneMeshes: [],
            lights: [],
            sceneLights: [],
            lightTargets: [],
            cameras: [],
            containerCameras: [],
            ibl: { textures: [], setup: [] },
            flowGraphs: [],
            flowGraphNodes: [],
            animationBindings: null,
            animation: null,
            meshes: [],
            geometries: [],
        },
    };
}

test("specializeGltf gates animationPointerMaterials on loader.animationPointer", () => {
    const pointerFeatureId = pinnedGltfFeatureId(
        new LoweringContext(),
        gltfFeatureModules.animationPointer,
    );
    const inactive = specializeGltf(
        materialPointerDocument([]),
        "inactive.glb",
    );
    assert.equal(inactive.loader?.animationPointer, false);
    assert.equal(inactive.features.animationPointerMaterials, false);

    const active = specializeGltf(
        materialPointerDocument([pointerFeatureId]),
        "active.glb",
    );
    assert.equal(active.loader?.animationPointer, true);
    assert.equal(active.features.animationPointerMaterials, true);
});

test("generation refuses exactly the ORM images the pinned loader composites", async () => {
    const specialize = async (occlusion: number, drawn = 0) => {
        const positions = Buffer.from(
            new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer,
        );
        const packaged = await packageGltfLoadPlan(
            buildGlb(
                {
                    asset: { version: "2.0" },
                    buffers: [{ byteLength: positions.length }],
                    bufferViews: [{ buffer: 0, byteLength: positions.length }],
                    accessors: [
                        {
                            bufferView: 0,
                            componentType: 5126,
                            count: 3,
                            type: "VEC3",
                            min: [0, 0, 0],
                            max: [1, 1, 0],
                        },
                    ],
                    images: [{ uri: "a.png" }, { uri: "b.png" }],
                    // Texture 2 names texture 0's image through its override.
                    textures: [
                        { source: 0 },
                        { source: 1 },
                        {
                            source: 1,
                            extensions: { EXT_texture_webp: { source: 0 } },
                        },
                    ],
                    materials: [
                        {
                            pbrMetallicRoughness: {
                                metallicRoughnessTexture: { index: 0 },
                            },
                            occlusionTexture: { index: occlusion },
                        },
                        {},
                    ],
                    meshes: [
                        {
                            primitives: [
                                {
                                    attributes: { POSITION: 0 },
                                    material: drawn,
                                },
                            ],
                        },
                    ],
                    nodes: [{ mesh: 0 }],
                    scenes: [{ nodes: [0] }],
                },
                positions,
            ),
            "orm.glb",
        );
        return specializeGltf(readGlbFixture(packaged).document, "orm.glb");
    };
    await assert.rejects(
        specialize(1),
        /^Error: orm\.glb: glTF ORM compositing requires decoded browser images/,
    );
    assert.ok((await specialize(0)).loader);
    assert.ok((await specialize(2)).loader);
    // The pin composites only a material it builds.
    assert.ok((await specialize(1, 1)).loader);
});

test("babylonLoaderCpp emits cubemap face suffixes from CUBE_FACE_SUFFIXES", () => {
    const source = babylonLoaderCpp("test provenance", undefined, {
        bakeLocalMatrix: "",
        materialProperties: "",
        textureSlots: "",
        cubeTexture: "",
        cubeFaceExtension: ".face",
        fileTextureLoad: "",
        submeshDefaults: "",
        hierarchy: "",
        meshConstruction: "",
        sceneData: "",
        materialMaps: "",
    });
    assert.match(
        source,
        new RegExp(
            `constexpr std::array<const char\\*, ${CUBE_FACE_SUFFIXES.length}> suffixes\\{`,
        ),
    );
    for (const suffix of CUBE_FACE_SUFFIXES) {
        assert.ok(
            source.includes(`"${suffix}.face"`),
            `expected babylonLoaderCpp to emit cubemap face suffix "${suffix}.face"`,
        );
    }
});
