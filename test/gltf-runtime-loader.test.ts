import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import type { Feature } from "../src/compiler/types.js";
import type { JsonObject } from "../src/json-fields.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { writeGlbFixture } from "./glb-fixture.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

interface LoadedMesh {
    name: string;
    node: string;
    vertices: { position: number[]; normal: number[]; uv: number[] }[];
    indices: number[];
    min: number[];
    max: number[];
    weights: number[];
    clockwise: boolean;
    material: number;
    orm: boolean;
    ormTexel: number[];
    metallic: number;
    roughness: number;
    occlusionStrength: number;
    emissive: number[];
    unlit: boolean;
    extras: unknown;
    retainsU32Indices: boolean;
}
type Loaded =
    { meshes: LoadedMesh[]; nodes: number } | { error: string; meshes?: never };

const tools = optionalNativeFixtureTools();
const features: readonly Feature[] = [
    "loader:gltf-runtime",
    "loader:gltf-cameras",
    "platform:web-objects",
    "material:pbr",
    "mesh:transform-node",
    "mesh:parenting",
    "scene:node-transforms",
    "renderer:scene",
];

const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
);
const positions = [-1, 0, 0, 1, 0, 0, 0, 2, 0.5];
const deltas = [0, 0, 1, 0, 0, 1, 0, 0, 1];

/** One triangle, its image and its two morph targets in one binary chunk. */
function triangle(): { document: JsonObject; binary: Buffer } {
    const parts = [
        Buffer.from(new Float32Array(positions).buffer),
        Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer),
        // Normalized unsigned bytes, four apart (KHR_mesh_quantization).
        Buffer.from([0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0]),
        Buffer.from(new Uint16Array([0, 1, 2, 0]).buffer),
        Buffer.from(new Float32Array(deltas).buffer),
        Buffer.concat([pixel, Buffer.alloc(4 - (pixel.length % 4))]),
        Buffer.from(new Uint32Array([0, 1, 2]).buffer),
    ];
    let offset = 0;
    const bufferViews = parts.map((part, index) => {
        const view = {
            buffer: 0,
            byteOffset: offset,
            byteLength: index === 5 ? pixel.length : part.length,
            ...(index === 2 ? { byteStride: 4 } : {}),
        };
        offset += part.length;
        return view;
    });
    const vec3 = { componentType: 5126, count: 3, type: "VEC3" };
    return {
        binary: Buffer.concat(parts),
        document: {
            asset: { version: "2.0" },
            extensionsUsed: ["KHR_mesh_quantization"],
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "holder", mesh: 0 }],
            meshes: [
                {
                    name: "shape",
                    primitives: [
                        {
                            attributes: {
                                POSITION: 0,
                                NORMAL: 1,
                                TEXCOORD_0: 2,
                            },
                            indices: 3,
                            material: 0,
                        },
                    ],
                },
            ],
            materials: [{}],
            textures: [{ source: 0 }],
            images: [{ bufferView: 5, mimeType: "image/png" }],
            accessors: [
                { bufferView: 0, ...vec3 },
                { bufferView: 1, ...vec3 },
                {
                    bufferView: 2,
                    componentType: 5121,
                    normalized: true,
                    count: 3,
                    type: "VEC2",
                },
                {
                    bufferView: 3,
                    componentType: 5123,
                    count: 3,
                    type: "SCALAR",
                },
                { bufferView: 4, ...vec3 },
                {
                    bufferView: 6,
                    componentType: 5125,
                    count: 3,
                    type: "SCALAR",
                },
            ],
            bufferViews,
            buffers: [{ byteLength: offset }],
        },
    };
}

/** What the generated loader makes of each document. */
function load(
    name: string,
    documents: readonly ((document: JsonObject) => JsonObject)[],
    damage: (glb: Buffer, index: number) => void = () => {},
): Loaded[] {
    const directory = resolve("artifacts", `gltf-runtime-loader-${name}`);
    mkdirSync(directory, { recursive: true });
    const paths = documents.map((change, index) => {
        const { document, binary } = triangle();
        const path = join(directory, `${index}.glb`);
        writeGlbFixture(path, change(document), binary);
        const glb = readFileSync(path);
        damage(glb, index);
        writeFileSync(path, glb);
        return path;
    });
    return runNativeFixture(tools!, "gltf-runtime-loader-check", {
        upstream: {
            features,
            sources: [
                "camera_math.cpp",
                "gltf_glb_parser.cpp",
                "gltf_runtime_loader.cpp",
                "gltf_runtime_loader.part1.cpp",
                "renderer_plan.cpp",
                "scene_core.cpp",
                "thin_instance_api.cpp",
            ],
        },
        flags: ["/DBBLITE_HAS_IMAGE_DECODER=1"],
        sources: ["native/src/pal_image.cpp"],
        libraries: ["SDL3.lib", "SDL3_image.lib"],
        args: paths,
    })
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line) as Loaded);
}

const primitive = (
    document: JsonObject,
    change: JsonObject,
    mesh: JsonObject = {},
): JsonObject => {
    const [definition] = document.meshes as {
        primitives: JsonObject[];
    }[];
    return {
        ...document,
        meshes: [
            {
                ...definition,
                ...mesh,
                primitives: [{ ...definition!.primitives[0], ...change }],
            },
        ],
    };
};
const using = (document: JsonObject, extension: string): JsonObject => ({
    ...document,
    extensionsUsed: [extension],
});

test(
    "a GLB loaded from bytes keeps the pin's geometry, weights and material rules",
    { skip: !tools },
    () => {
        const targets = [{ POSITION: 4 }, { POSITION: 4 }];
        const material =
            (value: JsonObject) =>
            (document: JsonObject): JsonObject => ({
                ...document,
                materials: [value],
            });
        const texture = { index: 0 };
        const [plain, mirrored, morphed, ...materials] = load("values", [
            (document) => document,
            (document) => ({
                ...document,
                nodes: [{ name: "holder", mesh: 0, scale: [-1, 1, 1] }],
            }),
            (document) => ({
                ...primitive(document, { targets }, { weights: [0.25] }),
                // The pin reads the mesh's weights, never the node's.
                nodes: [{ mesh: 0, weights: [1, 1] }],
            }),
            material({
                pbrMetallicRoughness: {
                    metallicFactor: 0,
                    roughnessFactor: 0.5,
                },
            }),
            material({ occlusionTexture: texture }),
            material({
                occlusionTexture: { ...texture, strength: 0.5 },
                pbrMetallicRoughness: { metallicRoughnessTexture: texture },
            }),
            material({ emissiveTexture: texture }),
            material({
                emissiveTexture: texture,
                emissiveFactor: [0.5, 0.25, 0],
            }),
            (document) => ({
                ...using(document, "KHR_materials_unlit"),
                materials: [{ extensions: { KHR_materials_unlit: {} } }],
            }),
        ]).map((loaded) => {
            assert.ok(loaded.meshes, JSON.stringify(loaded));
            assert.equal(loaded.meshes.length, 1);
            return loaded.meshes[0]!;
        });
        assert.deepEqual(
            plain!.vertices.map(({ position }) => position).flat(),
            positions,
        );
        assert.deepEqual(
            plain!.vertices.map(({ uv }) => uv),
            [
                [0, 0],
                [1, 0],
                [0, 1],
            ],
        );
        assert.deepEqual(plain!.indices, [0, 1, 2]);
        assert.deepEqual(
            [plain!.min, plain!.max],
            [
                [-1, 0, 0],
                [1, 2, 0.5],
            ],
        );
        assert.deepEqual([plain!.name, plain!.node], ["shape", "holder"]);
        assert.deepEqual(plain!.weights, []);
        assert.notEqual(plain!.clockwise, mirrored!.clockwise);
        assert.deepEqual(morphed!.weights, [0.25, 0]);
        // Factors without a texture ride the pin's 1x1 ORM texel.
        assert.deepEqual(
            [
                materials[0]!.ormTexel,
                materials[0]!.metallic,
                materials[0]!.roughness,
            ],
            [[255, 128, 0, 255], 1, 1],
        );
        // An occlusion texture alone fills the ORM slot, at full strength.
        assert.deepEqual(
            [plain!, ...materials].map(({ orm, occlusionStrength }) => [
                orm,
                occlusionStrength,
            ]),
            [
                [false, 0],
                [false, 0],
                [true, 1],
                [true, 1],
                [false, 0],
                [false, 0],
                [false, 0],
            ],
        );
        assert.deepEqual(materials[3]!.emissive, [1, 1, 1]);
        assert.deepEqual(materials[4]!.emissive, [0.5, 0.25, 0]);
        assert.deepEqual(
            materials.map(({ unlit }) => unlit),
            [false, false, false, false, false, true],
        );
    },
);

test(
    "a GLB loaded from bytes keeps its materials' extras and its indices' width",
    { skip: !tools },
    () => {
        const extras = { tag: "wall", ids: [1, null] };
        const loaded = load("retained", [
            (document) => document,
            (document) => ({
                ...primitive(document, { indices: 5 }),
                materials: [{ extras }],
            }),
        ]).map(({ meshes }) => meshes![0]!);
        assert.deepEqual(
            loaded.map(({ indices, extras: kept, retainsU32Indices }) => ({
                indices,
                kept,
                retainsU32Indices,
            })),
            [
                { indices: [0, 1, 2], kept: null, retainsU32Indices: false },
                { indices: [0, 1, 2], kept: extras, retainsU32Indices: true },
            ],
        );
    },
);

test(
    "a GLB loaded from bytes refuses by name what the runtime loader does not carry",
    { skip: !tools },
    () => {
        const cases: [
            names: string,
            change: (document: JsonObject) => JsonObject,
        ][] = [
            ...[
                "KHR_lights_punctual",
                "KHR_materials_variants",
                "KHR_materials_transmission",
                "KHR_draco_mesh_compression",
                "EXT_meshopt_compression",
                "KHR_texture_basisu",
                "EXT_mesh_gpu_instancing",
            ].map((name): (typeof cases)[number] => [
                name,
                (document) => using(document, name),
            ]),
            [
                "KHR_materials_clearcoat",
                (document) => ({
                    ...using(document, "KHR_materials_clearcoat"),
                    materials: [
                        {
                            extensions: {
                                KHR_materials_clearcoat: { clearcoatFactor: 1 },
                            },
                        },
                    ],
                }),
            ],
            [
                "sparse accessors",
                (document) => ({
                    ...document,
                    accessors: [
                        { sparse: {} },
                        ...(document.accessors as JsonObject[]),
                    ],
                }),
            ],
            [
                "skinned meshes",
                (document) => ({
                    ...primitive(document, {
                        attributes: {
                            POSITION: 0,
                            NORMAL: 1,
                            JOINTS_0: 0,
                            WEIGHTS_0: 0,
                        },
                    }),
                    skins: [{ joints: [0] }],
                }),
            ],
            [
                "animations",
                (document) => ({
                    ...document,
                    animations: [{ channels: [], samplers: [] }],
                }),
            ],
            [
                "imported cameras",
                (document) => ({
                    ...document,
                    cameras: [{ type: "perspective" }],
                }),
            ],
            [
                "a primitive that is not a triangle list",
                (document) => primitive(document, { mode: 1 }),
            ],
            [
                "a primitive without NORMAL",
                (document) =>
                    primitive(document, { attributes: { POSITION: 0 } }),
            ],
            [
                "a buffer outside the binary chunk",
                (document) => ({
                    ...document,
                    buffers: [{ byteLength: 4, uri: "mesh.bin" }],
                }),
            ],
            [
                "an image outside the binary chunk",
                (document) => ({ ...document, images: [{ uri: "a.png" }] }),
            ],
            [
                "a material texture on a second UV set",
                (document) => ({
                    ...document,
                    materials: [{ normalTexture: { index: 0, texCoord: 1 } }],
                }),
            ],
            [
                "a mesh outside the default scene",
                (document) => ({
                    ...document,
                    nodes: [{}, { mesh: 0 }],
                }),
            ],
        ];
        const loaded = load(
            "refusals",
            cases.map(([, change]) => change),
        );
        cases.forEach(([names], index) => {
            const result = loaded[index]!;
            assert.ok("error" in result, `${names} loaded`);
            assert.match(
                result.error,
                /^loadGltf from bytes does not support /,
                names,
            );
            assert.ok(result.error.includes(names), result.error);
        });
    },
);

test(
    "a damaged GLB is accepted or refused as the pin's container parser does",
    { skip: !tools },
    async () => {
        const parser = await importPinnedModule<{
            parseGlbContainer(buffer: ArrayBuffer): { json: unknown };
        }>("loader-gltf/gltf-glb-parser.js");
        const binHeader = (glb: Buffer): number => 20 + glb.readUInt32LE(12);
        const cases: [
            expected: string | RegExp | undefined,
            damage: (glb: Buffer) => void,
        ][] = [
            [undefined, () => {}],
            ["#295", (glb) => glb.writeUInt32LE(0, 0)],
            ["#296", (glb) => glb.writeUInt32LE(0, 16)],
            ["#297", (glb) => glb.writeUInt32LE(0, binHeader(glb) + 4)],
            // A byte order mark before the document, over its padding.
            [
                undefined,
                (glb) => {
                    glb.copy(glb, 23, 20, binHeader(glb) - 3);
                    glb.set([0xef, 0xbb, 0xbf], 20);
                },
            ],
            // Padding JSON does not know as white space.
            [/./, (glb) => glb.writeUInt8(0, binHeader(glb) - 1)],
            [/./, (glb) => glb.writeUInt32LE(1 << 20, 12)],
            [/./, (glb) => glb.writeUInt32LE(1 << 20, binHeader(glb))],
        ];
        const glbs: Buffer[] = [];
        const loaded = load(
            "containers",
            cases.map(() => (document) => {
                // Three bytes of padding end the document's chunk.
                const padded = { ...document, extras: "" };
                const length = JSON.stringify(padded).length;
                return {
                    ...padded,
                    extras: " ".repeat((5 - (length % 4)) % 4),
                };
            }),
            (glb, index) => {
                cases[index]![1](glb);
                glbs.push(Buffer.from(glb));
            },
        );
        cases.forEach(([expected], index) => {
            const parse = (): unknown =>
                parser.parseGlbContainer(new Uint8Array(glbs[index]!).buffer);
            const result = loaded[index]!;
            const error = "error" in result ? result.error : undefined;
            if (expected === undefined) {
                parse();
                assert.equal(error, undefined);
            } else if (typeof expected === "string") {
                assert.throws(parse, new RegExp(expected));
                assert.equal(error, expected);
            } else {
                assert.throws(parse);
                assert.match(error ?? "", expected);
            }
        });
    },
);
