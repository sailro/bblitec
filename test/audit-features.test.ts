import assert from "node:assert/strict";
import test from "node:test";
import { specializeGltf } from "../src/asset-specializer.js";
import { CUBE_FACE_SUFFIXES } from "../src/cube-face-suffixes.js";
import { GLTF_MESH_PLAN } from "../src/gltf-document.js";
import {
    gltfFeatureModules,
    pinnedGltfFeatureId,
} from "../src/gltf-mesh-plan.js";
import type { JsonObject } from "../src/json-fields.js";
import { LoweringContext } from "../src/lowering/context.js";
import { babylonLoaderCpp } from "../src/lowering/templates/babylon-loader-cpp.js";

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

test("babylonLoaderCpp emits cubemap face suffixes from CUBE_FACE_SUFFIXES", () => {
    const source = babylonLoaderCpp("test provenance", undefined, {
        bakeLocalMatrix: "",
        materialProperties: "",
        textureSlots: "",
        cubeTexture: "",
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
            source.includes(`"${suffix}.jpg"`),
            `expected babylonLoaderCpp to emit cubemap face suffix "${suffix}.jpg"`,
        );
    }
});
