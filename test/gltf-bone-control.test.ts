import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import type { JsonObject } from "../src/json-fields.js";
import { packageGltfMeshPlan } from "../src/gltf-mesh-plan.js";
import { doctoredContext } from "./doctored-store.js";
import { writeGlbFixture } from "./glb-fixture.js";
import { gltfMeshPlan } from "./gltf-mesh-fixture.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

/**
 * A skin two nodes use, one through a mesh of two primitives, and a second
 * skin; joints with a shared name, an empty name and no name.
 */
function rig(): { document: JsonObject; bin: DataView } {
    const parts = [
        new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
        new Uint8Array(12),
        new Uint8Array(
            new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]).buffer,
        ),
    ];
    let offset = 0;
    const bufferViews = parts.map((part) => {
        const view = {
            buffer: 0,
            byteOffset: offset,
            byteLength: part.length,
        };
        offset += part.length;
        return view;
    });
    const primitive = {
        attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 },
    };
    const bytes = Buffer.concat(parts);
    return {
        bin: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        document: {
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0, 4, 5, 6, 7] }],
            nodes: [
                { name: "hip", children: [1, 2, 3] },
                { name: "hip" },
                { name: "" },
                {},
                { mesh: 0, skin: 0 },
                { mesh: 1, skin: 0 },
                { mesh: 1 },
                { mesh: 1, skin: 1 },
            ],
            skins: [{ joints: [0, 1, 2, 3] }, { joints: [3, 1] }],
            meshes: [
                { primitives: [primitive, primitive] },
                { primitives: [primitive] },
            ],
            accessors: [
                { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
                { bufferView: 1, componentType: 5121, count: 3, type: "VEC4" },
                { bufferView: 2, componentType: 5126, count: 3, type: "VEC4" },
            ],
            bufferViews,
            buffers: [{ byteLength: offset }],
        },
    };
}

const shared = {
    bones: [
        { name: "hip", node: 0 },
        { name: "hip", node: 1 },
        { name: "", node: 2 },
        { name: "bone_3", node: 3 },
    ],
    names: [
        { name: "hip", bone: 0 },
        { name: "", bone: 2 },
        { name: "bone_3", bone: 3 },
    ],
};
const second = {
    bones: [
        { name: "bone_3", node: 3 },
        { name: "hip", node: 1 },
    ],
    names: [
        { name: "bone_3", bone: 0 },
        { name: "hip", bone: 1 },
    ],
};

test("the plan holds the skeletons the pinned bone-control builder makes", async () => {
    const module = "src/skeleton/bone-control.ts";
    const { document, bin } = rig();
    const plan = async (context?: ReturnType<typeof doctoredContext>) =>
        (await gltfMeshPlan(document, bin, context, { boneControl: true }))
            .skeletons;
    assert.deepEqual(await plan(), [shared, shared, second]);
    assert.equal((await gltfMeshPlan(document, bin)).skeletons, undefined);
    // Other skip conditions, and another bone for a repeated name.
    assert.deepEqual(
        await plan(
            doctoredContext(
                module,
                "node.skin === undefined || !json.skins",
                "node.skin === undefined || nodeIdx === 5 || !json.skins",
            ),
        ),
        [shared, second],
    );
    assert.deepEqual(
        (
            await plan(
                doctoredContext(
                    module,
                    "if (!byName.has(bone.name))",
                    "if (bone.name)",
                ),
            )
        )?.[0]?.names,
        [
            { name: "hip", bone: 1 },
            { name: "bone_3", bone: 3 },
        ],
    );
});

const tools = optionalNativeFixtureTools();

test(
    "a loaded file has the pin's skeletons, bones and name lookup",
    { skip: !tools },
    async () => {
        const { document, bin } = rig();
        const directory = resolve("artifacts/test-gltf-bone-control");
        mkdirSync(directory, { recursive: true });
        const path = join(directory, "rig.glb");
        writeGlbFixture(
            path,
            document,
            await packageGltfMeshPlan(document, bin, undefined, {
                boneControl: true,
            }),
        );
        const names = ["hip", "", "bone_3", "absent"];
        const output = runNativeFixture(tools!, "gltf-bone-control-check", {
            upstream: {
                features: [
                    "loader:gltf",
                    "loader:gltf-bone-control",
                    "material:pbr",
                    "renderer:scene",
                ],
                sources: [
                    "camera_math.cpp",
                    "gltf_glb_parser.cpp",
                    "gltf_loader.cpp",
                    "renderer_plan.cpp",
                    "scene_core.cpp",
                    "thin_instance_api.cpp",
                    "variant_data.cpp",
                ],
                options: { gpuDeformation: true },
            },
            flags: ["/DBBLITE_HAS_IMAGE_DECODER=1"],
            sources: ["native/src/pal.cpp", "native/src/pal_image.cpp"],
            libraries: ["SDL3.lib", "SDL3_image.lib"],
            args: [path, ...names],
        });
        assert.deepEqual(
            JSON.parse(output),
            [shared, shared, second].map(({ bones, names: lookup }) => ({
                bones,
                found: names.map((name) => {
                    const row = lookup.find((entry) => entry.name === name);
                    return row ? bones[row.bone]!.node : null;
                }),
            })),
        );
    },
);
