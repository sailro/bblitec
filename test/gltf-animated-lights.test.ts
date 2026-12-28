import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import type { JsonObject } from "../src/json-fields.js";
import {
    packageGltfMeshPlan,
    packagedGltfMeshPlan,
} from "../src/gltf-mesh-plan.js";
import { writeGlbFixture } from "./glb-fixture.js";
import { readPackedGltfAttribute } from "./gltf-mesh-fixture.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const half = Math.fround(Math.SQRT1_2);
const times = [0, 1, 2];
/** Three keys per channel: LINEAR but for the rotations, which are STEP. */
const channels = [
    {
        node: 1,
        path: "translation",
        keys: [
            [0, 0, 0],
            [4, 0, -2],
            [4, 8, 0],
        ],
    },
    {
        node: 1,
        path: "rotation",
        keys: [
            [0, 0, 0, 1],
            [0, half, 0, half],
            [half, 0, 0, half],
        ],
    },
    {
        node: 2,
        path: "translation",
        keys: [
            [1, 2, 3],
            [3, 2, 1],
            [-1, 0, 1],
        ],
    },
    {
        node: 4,
        path: "rotation",
        keys: [
            [half, 0, 0, half],
            [0, half, 0, half],
            [0, 0, 0, 1],
        ],
    },
    {
        node: 4,
        path: "scale",
        keys: [
            [1, 1, 1],
            [2, 1, 4],
            [1, 3, 1],
        ],
    },
];

/** A light on an animated node, one under an animated parent, one on both arms. */
function lamps(): { document: JsonObject; binary: Buffer } {
    const parts = [
        [0, 0, 0, 1, 0, 0, 0, 1, 0],
        times,
        ...channels.map(({ keys }) => keys.flat()),
    ].map((values) => Buffer.from(new Float32Array(values).buffer));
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
    const light = (index: number): JsonObject => ({
        extensions: { KHR_lights_punctual: { light: index } },
    });
    return {
        binary: Buffer.concat(parts),
        document: {
            asset: { version: "2.0" },
            extensionsUsed: ["KHR_lights_punctual"],
            extensions: {
                KHR_lights_punctual: {
                    lights: [
                        { type: "point" },
                        { type: "directional" },
                        { type: "spot", spot: { outerConeAngle: 0.5 } },
                    ],
                },
            },
            scene: 0,
            scenes: [{ nodes: [0, 1, 4] }],
            nodes: [
                { mesh: 0 },
                { name: "carrier", children: [2, 3] },
                { name: "point", ...light(0) },
                { name: "sun", translation: [0, 0, 1], ...light(1) },
                { name: "spot", translation: [0, 5, 0], ...light(2) },
            ],
            meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
            accessors: [
                { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
                {
                    bufferView: 1,
                    componentType: 5126,
                    count: 3,
                    type: "SCALAR",
                    min: [0],
                    max: [2],
                },
                ...channels.map(({ keys }, index) => ({
                    bufferView: index + 2,
                    componentType: 5126,
                    count: 3,
                    type: `VEC${keys[0]!.length}`,
                })),
            ],
            bufferViews,
            buffers: [{ byteLength: offset }],
            animations: [
                {
                    samplers: channels.map(({ path }, index) => ({
                        input: 1,
                        output: index + 2,
                        interpolation: path === "rotation" ? "STEP" : "LINEAR",
                    })),
                    channels: channels.map(({ node, path }, index) => ({
                        sampler: index,
                        target: { node, path },
                    })),
                },
            ],
        },
    };
}

const packaged = async (document: JsonObject, binary: Buffer) =>
    packageGltfMeshPlan(
        document,
        new DataView(binary.buffer, binary.byteOffset, binary.byteLength),
    );

/** The pin's own lights of the file whose nodes rest where the clip puts them at `time`. */
async function pinnedLights(time: number): Promise<unknown> {
    const { document, binary } = lamps();
    const nodes = document.nodes as JsonObject[];
    const key = Math.floor(time);
    for (const { node, path, keys } of channels)
        nodes[node]![path] = keys[key]!.map((value, lane) =>
            path === "rotation"
                ? value
                : value + (keys[key + 1]![lane]! - value) * (time - key),
        );
    delete document.animations;
    const bytes = await packaged(document, binary);
    return packagedGltfMeshPlan(document).lights.map((light) => ({
        kind: light.kind,
        position: readPackedGltfAttribute(document, bytes, light.world).slice(
            12,
            15,
        ),
        direction: light.direction,
    }));
}

const tools = optionalNativeFixtureTools();

test(
    "punctual lights follow their animated nodes and parents as the pin's do",
    { skip: !tools },
    async () => {
        const { document, binary } = lamps();
        const directory = resolve("artifacts/test-gltf-animated-lights");
        mkdirSync(directory, { recursive: true });
        const path = join(directory, "lamps.glb");
        writeGlbFixture(path, document, await packaged(document, binary));
        const lines = runNativeFixture(tools!, "gltf-animated-lights-check", {
            upstream: {
                features: ["loader:gltf", "material:pbr", "renderer:scene"],
                sources: [
                    "camera_math.cpp",
                    "gltf_glb_parser.cpp",
                    "gltf_loader.cpp",
                    "renderer_plan.cpp",
                    "scene_core.cpp",
                    "thin_instance_api.cpp",
                    "variant_data.cpp",
                ],
                options: { gpuDeformation: true, punctualLights: true },
            },
            flags: ["/DBBLITE_HAS_IMAGE_DECODER=1"],
            sources: ["native/src/pal.cpp", "native/src/pal_image.cpp"],
            libraries: ["SDL3.lib", "SDL3_image.lib"],
            args: [path, "500", "750", "250"],
        })
            .trim()
            .split(/\r?\n/)
            .map(
                (line) =>
                    JSON.parse(line) as {
                        position: number[];
                        direction: number[];
                    }[],
            );
        const kinds = ["point", "directional", "spot"] as const;
        const expected = [];
        for (const time of [0.5, 1.25, 1.5])
            expected.push(await pinnedLights(time));
        const zeroed = (values: number[]): number[] =>
            values.map((value) => value + 0);
        assert.deepEqual(
            lines.map((lights) =>
                lights.map(({ position, direction }, index) => ({
                    kind: kinds[index],
                    position: zeroed(position),
                    // A point light has none.
                    direction:
                        kinds[index] === "point"
                            ? undefined
                            : zeroed(direction),
                })),
            ),
            (expected as { position: number[]; direction?: number[] }[][]).map(
                (lights) =>
                    lights.map((light) => ({
                        ...light,
                        position: zeroed(light.position),
                        direction: light.direction && zeroed(light.direction),
                    })),
            ),
        );
    },
);
