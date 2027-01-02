import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { specializeGltf } from "../src/asset-specializer.js";
import { packageGltf } from "../src/gltf-packager.js";
import { prepareAssetDecoders } from "../src/asset-decoders.js";
import { resolveBrowserPath } from "../src/browser-path.js";
import {
    GLTF_SOURCE_ALBEDO_IDENTITIES,
    glbEmbeddedImage,
    glbEmbeddedImages,
    isGlb,
    isGlbImageMember,
    parseGlbJson,
} from "../src/gltf-document.js";
import { downloadCached } from "../src/asset-download-cache.js";
import { pinnedLabPublicUrl } from "../src/pinned-lab-public.js";
import {
    buildGlb,
    readGlbFixture,
    resolveGeometryExtensions,
} from "./glb-fixture.js";

test("packages external glTF buffers and images into a GLB", async () => {
    const directory = mkdtempSync(join(tmpdir(), "bblitec-gltf-package-"));
    try {
        mkdirSync(join(directory, "textures"));
        writeFileSync(join(directory, "mesh.bin"), Buffer.from([1, 2, 3, 4]));
        writeFileSync(
            join(directory, "textures", "color.png"),
            Buffer.from([5, 6, 7]),
        );
        writeFileSync(
            join(directory, "scene.gltf"),
            JSON.stringify({
                asset: { version: "2.0" },
                buffers: [{ uri: "mesh.bin", byteLength: 4 }],
                bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }],
                images: [{ uri: "textures/color.png" }],
                textures: [{ source: 0 }],
                materials: [{ normalTexture: { index: 0, scale: 0.35 } }],
            }),
        );
        const inputs = new Set<string>();
        const glb = Buffer.from(
            await packageGltf("scene.gltf", directory, false, [], {}, inputs),
        );
        assert.deepEqual(
            inputs,
            new Set(
                ["scene.gltf", "mesh.bin", "textures/color.png"].map((file) =>
                    join(directory, file),
                ),
            ),
        );
        assert.equal(glb.readUInt32LE(0), 0x46546c67);
        const jsonLength = glb.readUInt32LE(12);
        const document = JSON.parse(
            glb
                .subarray(20, 20 + jsonLength)
                .toString("utf8")
                .trim(),
        ) as {
            buffers: Array<{ byteLength: number }>;
            bufferViews: Array<{
                buffer: number;
                byteOffset: number;
                byteLength: number;
            }>;
            images: Array<{
                bufferView: number;
                mimeType: string;
                uri?: string;
            }>;
            materials: Array<{
                normalTexture: { index: number; scale: number };
            }>;
        };
        assert.equal(document.buffers.length, 1);
        assert.equal(document.bufferViews.length, 2);
        assert.deepEqual(document.images, [
            { bufferView: 1, mimeType: "image/png" },
        ]);
        assert.equal(document.images[0]?.uri, undefined);
        assert.deepEqual(document.materials[0]?.normalTexture, {
            index: 0,
            scale: 0.35,
        });
        assert.equal(GLTF_SOURCE_ALBEDO_IDENTITIES in document, false);
        const observed = readGlbFixture(
            Buffer.from(await packageGltf("scene.gltf", directory, true)),
        );
        assert.deepEqual(observed.document[GLTF_SOURCE_ALBEDO_IDENTITIES], {
            materials: [0, 1],
            fallbackTexels: {
                0: [255, 255, 255, 255],
                1: [255, 255, 255, 255],
            },
        });
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("preserves an untagged required meshopt fallback until decoding", async () => {
    const directory = mkdtempSync(join(tmpdir(), "bblitec-gltf-meshopt-"));
    try {
        writeFileSync(
            join(directory, "compressed.bin"),
            Buffer.from([10, 20, 30, 40]),
        );
        writeFileSync(
            join(directory, "scene.gltf"),
            JSON.stringify({
                asset: { version: "2.0" },
                extensionsUsed: ["EXT_meshopt_compression"],
                extensionsRequired: ["EXT_meshopt_compression"],
                buffers: [
                    { uri: "compressed.bin", byteLength: 4 },
                    { byteLength: 12 },
                ],
                bufferViews: [
                    {
                        buffer: 1,
                        byteOffset: 0,
                        byteLength: 12,
                        byteStride: 4,
                        extensions: {
                            EXT_meshopt_compression: {
                                buffer: 0,
                                byteOffset: 0,
                                byteLength: 4,
                                byteStride: 4,
                                count: 3,
                                mode: "ATTRIBUTES",
                            },
                        },
                    },
                ],
            }),
        );

        const packaged = readGlbFixture(
            await packageGltf("scene.gltf", directory),
        );
        assert.deepEqual(packaged.document.buffers, [
            { byteLength: 4 },
            { byteLength: 12 },
        ]);
        assert.deepEqual(packaged.document.bufferViews, [
            {
                buffer: 1,
                byteOffset: 0,
                byteLength: 12,
                byteStride: 4,
                extensions: {
                    EXT_meshopt_compression: {
                        buffer: 0,
                        byteOffset: 0,
                        byteLength: 4,
                        byteStride: 4,
                        count: 3,
                        mode: "ATTRIBUTES",
                    },
                },
            },
        ]);
        assert.deepEqual([...packaged.binary.subarray(0, 4)], [10, 20, 30, 40]);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("resolves meshopt packaging shapes in pinned order without leaking decoder state", async () => {
    // BrainStem bufferView 5: 18 tightly encoded MAT4 rows. Keeping one real
    // stream in the fixture exercises the pinned WASM decoder rather than only
    // the JSON packaging path.
    const compressed = Buffer.from(
        "oAUD/A/Pvr38+3AYWG8YwAAAAFgFA/wPz5STpqUw67oy68AAAAC6BQP8D88YF6eokLEgkrHAAAAAIAIAA0NAADQANAcAAACRzkkO+/zgTkDDpiFA8AAAAMOmBwAAAMCYJoJfYJ0AkT+5c5HwAAAAP7kHAAAA/ufo/V5dWNJ5VnpVefAAAABWegUD//39gRXpfZeYl+0J/BDwAAAACfwFA/wP/25t+vmB485qU+PwAAAAzmoFA/wP/yQjiYoqL4FaWC/wAAAAgVoFA/wP/6Khurn8avHKQWrwAAAA8coFA/wN/YeIeHd+8v/v8AAAAPL/AAAAAAUD/A/Pk5R0c4Vj6oVjwAAAAOoFA/wPjyIhf4AqKyorgAAAAAUD/A/PoqG6ufxqmvxqwAAAAJoFA/wNzXh3h4iBhH7AAAAAewcARLM3lA1IACIhtWJfcXBi8AAAAF9xBwBaWzE0fHsApaatPte5qz7wAAAA17kHACQlP0Y1AAA8O3ofm7IKH/AAAACbsgUD/Az87/Dv8O37E+/wAAAA+xMFA/wP/+nq7u1RETrA5xHwAAAAOsAFA/wO/hcYGRolN1oj8AAAADdaBQGYD/92mZm8eJnwAAAAmbwFAAAPP/wE//wEMAAAAP8AAAAABQP8D/+RkhESMVdKQDFX8AAAAEpABQP8D//Av4GCnXMjyZ1z8AAAACPJBQP8D//+/f791XlFadV58AAAAEVpBQP8Df1+fYGChQ+YevAAAAAPZwUD/A//b3BjZBM+WpMDPvAAAABakwUD/A//IyTr7PZb81j4W/AAAADzWAUD/A72FhWpqgO7vPAAAAC7vAUD/Aw8AwQDBP///zAAAAD/BwCfZ8f7f3oAODfub0a14G/wAAAARrUFN/yf/yIxMoiHqz7Vua0+8AAAANW5BwBITWhXaKsASknZH5uLtx/wAAAAm4sFA/wM/O/w7/Dt+4J68AAAAPuCAAAAAAcAAACYvImokjxBXdEjAPbRwAAAACMHAAAA3Cd9ewegKEjv4QAt78AAAADhBQP/j8+r5N/czjrAO4PAwAAAADsBA8wMDIH///z/BwDNW4a/sCSXv7goWpKVVVrwAAAAkpUHAK82PCZD5rLW7Hsvr3OrL/AAAACvcwcAMIZ8pYiJAAYLlbkRYGy58AAAABFgBQAYDPz/A//78AAAAAP/BwAJRr69u5yl+YRQKDfcyyjwAAAAN9wHAIRpcG9HSGpJ7gm9+ypvvfAAAAD7KgcAfcBeXT49v1UrHmyni8hs8AAAAKeLBTmZz/94//3+/f///vAAAAD9/wAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAAA8AgLQAAIC/AAAAAAAAAAAAAIA/Yu8utAAAAAAAAAAAGTJqvwAAAAAAAIA/",
        "base64",
    );
    const glb = buildGlb(
        {
            asset: { version: "2.0" },
            extensionsUsed: [
                "EXT_meshopt_compression",
                "KHR_mesh_quantization",
            ],
            extensionsRequired: [
                "EXT_meshopt_compression",
                "KHR_mesh_quantization",
            ],
            buffers: [
                { byteLength: compressed.length },
                {
                    byteLength: 1152,
                    extensions: {
                        EXT_meshopt_compression: { fallback: true },
                    },
                },
            ],
            bufferViews: [
                {
                    buffer: 1,
                    byteOffset: 0,
                    byteLength: 1152,
                    byteStride: 64,
                    extensions: {
                        EXT_meshopt_compression: {
                            buffer: 0,
                            byteOffset: 0,
                            byteLength: compressed.length,
                            byteStride: 64,
                            count: 18,
                            mode: "ATTRIBUTES",
                        },
                    },
                },
            ],
            accessors: [
                {
                    bufferView: 0,
                    byteOffset: 0,
                    componentType: 5122,
                    count: 1,
                    type: "VEC4",
                },
            ],
        },
        compressed,
    );
    const decoderGlobal = globalThis as typeof globalThis & {
        MeshoptDecoder?: unknown;
    };
    const previous = Object.getOwnPropertyDescriptor(
        globalThis,
        "MeshoptDecoder",
    );
    const sentinel = Object.freeze({ sentinel: "meshopt-global" });
    Object.defineProperty(globalThis, "MeshoptDecoder", {
        configurable: true,
        value: sentinel,
        writable: true,
    });
    try {
        const resolved = readGlbFixture(
            await resolveGeometryExtensions(glb, "meshopt-fixture.glb"),
        );
        const document = resolved.document as {
            accessors: unknown[];
            bufferViews: unknown[];
            buffers: Array<{ byteLength: number }>;
            extensionsRequired?: string[];
            extensionsUsed: string[];
        };
        assert.equal(decoderGlobal.MeshoptDecoder, sentinel);
        assert.deepEqual(document.extensionsUsed, []);
        assert.equal(document.extensionsRequired, undefined);
        assert.deepEqual(document.buffers, [
            { byteLength: resolved.binary.length },
        ]);
        const decodedView = document.bufferViews[0] as {
            byteOffset: number;
            byteLength: number;
            extensions?: Record<string, unknown>;
        };
        const decoded = resolved.binary.subarray(
            decodedView.byteOffset,
            decodedView.byteOffset + decodedView.byteLength,
        );
        assert.equal(decoded.length, 1152);
        assert.equal(
            createHash("sha256").update(decoded).digest("hex"),
            "c22eed25def42824d73001b7decc35cb7dfa702cc483f47342be93c0bf487018",
        );
        assert.equal(
            decodedView.extensions?.EXT_meshopt_compression,
            undefined,
        );
        const accessor = document.accessors[0] as {
            bufferView: number;
            componentType: number;
        };
        assert.equal(accessor.componentType, 5126);
        assert.equal(accessor.bufferView, 1);

        const directory = mkdtempSync(
            // Keep the retry child below the repository so the pinned-module
            // importer can find the checkout while its cwd-relative decoder
            // cache remains isolated from the already-successful parent.
            join(process.cwd(), "artifacts", "meshopt-contracts-"),
        );
        try {
            // A tagged fallback may still carry a URI. Packaging embeds both
            // physical buffers, rebases the fallback and compressed ranges
            // independently, and leaves the pinned hook to materialize the
            // same decoded view as the URI-less form above.
            writeFileSync(join(directory, "compressed.bin"), compressed);
            writeFileSync(join(directory, "fallback.bin"), Buffer.alloc(1152));
            writeFileSync(
                join(directory, "uri-fallback.gltf"),
                JSON.stringify({
                    asset: { version: "2.0" },
                    extensionsUsed: ["EXT_meshopt_compression"],
                    extensionsRequired: ["EXT_meshopt_compression"],
                    buffers: [
                        {
                            uri: "compressed.bin",
                            byteLength: compressed.length,
                        },
                        {
                            uri: "fallback.bin",
                            byteLength: 1152,
                            extensions: {
                                EXT_meshopt_compression: { fallback: true },
                            },
                        },
                    ],
                    bufferViews: [
                        {
                            buffer: 1,
                            byteOffset: 0,
                            byteLength: 1152,
                            byteStride: 64,
                            extensions: {
                                EXT_meshopt_compression: {
                                    buffer: 0,
                                    byteOffset: 0,
                                    byteLength: compressed.length,
                                    byteStride: 64,
                                    count: 18,
                                    mode: "ATTRIBUTES",
                                },
                            },
                        },
                    ],
                }),
            );
            const uriPackagedBytes = await packageGltf(
                "uri-fallback.gltf",
                directory,
            );
            const uriPackaged = readGlbFixture(uriPackagedBytes);
            assert.deepEqual(uriPackaged.document.buffers, [
                { byteLength: compressed.length + 1152 },
            ]);
            const uriPackagedView = uriPackaged.document.bufferViews as Array<{
                buffer: number;
                byteOffset: number;
                extensions: {
                    EXT_meshopt_compression: {
                        buffer: number;
                        byteOffset: number;
                    };
                };
            }>;
            assert.equal(uriPackagedView[0]!.buffer, 0);
            assert.equal(uriPackagedView[0]!.byteOffset, compressed.length);
            assert.equal(
                uriPackagedView[0]!.extensions.EXT_meshopt_compression.buffer,
                0,
            );
            assert.equal(
                uriPackagedView[0]!.extensions.EXT_meshopt_compression
                    .byteOffset,
                0,
            );
            const uriResolved = readGlbFixture(
                await resolveGeometryExtensions(
                    uriPackagedBytes,
                    "uri-fallback.gltf",
                ),
            );
            const uriResolvedView = (
                uriResolved.document.bufferViews as Array<{
                    byteOffset: number;
                    byteLength: number;
                    extensions?: Record<string, unknown>;
                }>
            )[0]!;
            assert.deepEqual(uriResolved.document.extensionsUsed, []);
            assert.equal(uriResolved.document.extensionsRequired, undefined);
            assert.equal(
                uriResolvedView.extensions?.EXT_meshopt_compression,
                undefined,
            );
            assert.equal(
                createHash("sha256")
                    .update(
                        uriResolved.binary.subarray(
                            uriResolvedView.byteOffset,
                            uriResolvedView.byteOffset +
                                uriResolvedView.byteLength,
                        ),
                    )
                    .digest("hex"),
                "c22eed25def42824d73001b7decc35cb7dfa702cc483f47342be93c0bf487018",
            );

            // Keep the compressed source in an existing GLB buffer 0, with
            // sparse indices/values following it. This forces the complete
            // meshopt -> sparse -> quantization order, then hands the result
            // to the same specializer/document reader generation uses.
            const sparseIndexOffset = compressed.length;
            const sparseValuesOffset = (sparseIndexOffset + 4) & ~3;
            const combinedBinary = Buffer.alloc(sparseValuesOffset + 6);
            compressed.copy(combinedBinary);
            combinedBinary[sparseIndexOffset] = 1;
            combinedBinary.writeInt16LE(100, sparseValuesOffset);
            combinedBinary.writeInt16LE(-200, sparseValuesOffset + 2);
            combinedBinary.writeInt16LE(300, sparseValuesOffset + 4);
            writeFileSync(
                join(directory, "combined.glb"),
                buildGlb(
                    {
                        asset: { version: "2.0" },
                        extensionsUsed: [
                            "EXT_meshopt_compression",
                            "KHR_mesh_quantization",
                        ],
                        extensionsRequired: [
                            "EXT_meshopt_compression",
                            "KHR_mesh_quantization",
                        ],
                        buffers: [
                            { byteLength: combinedBinary.length },
                            {
                                byteLength: 1152,
                                extensions: {
                                    EXT_meshopt_compression: {
                                        fallback: true,
                                    },
                                },
                            },
                        ],
                        bufferViews: [
                            {
                                buffer: 1,
                                byteOffset: 0,
                                byteLength: 1152,
                                byteStride: 64,
                                extensions: {
                                    EXT_meshopt_compression: {
                                        buffer: 0,
                                        byteOffset: 0,
                                        byteLength: compressed.length,
                                        byteStride: 64,
                                        count: 18,
                                        mode: "ATTRIBUTES",
                                    },
                                },
                            },
                            {
                                buffer: 0,
                                byteOffset: sparseIndexOffset,
                                byteLength: 1,
                            },
                            {
                                buffer: 0,
                                byteOffset: sparseValuesOffset,
                                byteLength: 6,
                            },
                        ],
                        accessors: [
                            {
                                bufferView: 0,
                                byteOffset: 0,
                                componentType: 5122,
                                count: 3,
                                type: "VEC3",
                                sparse: {
                                    count: 1,
                                    indices: {
                                        bufferView: 1,
                                        componentType: 5121,
                                    },
                                    values: { bufferView: 2 },
                                },
                            },
                        ],
                        meshes: [
                            {
                                name: "Combined",
                                primitives: [{ attributes: { POSITION: 0 } }],
                            },
                        ],
                        nodes: [{ name: "CombinedNode", mesh: 0 }],
                    },
                    combinedBinary,
                ),
            );
            const combinedPackagedBytes = await packageGltf(
                "combined.glb",
                directory,
            );
            const combinedPackaged = readGlbFixture(combinedPackagedBytes);
            assert.equal(
                (
                    combinedPackaged.document.bufferViews as Array<{
                        extensions?: {
                            EXT_meshopt_compression?: { buffer: number };
                        };
                    }>
                )[0]!.extensions?.EXT_meshopt_compression?.buffer,
                0,
            );
            const combinedResolvedBytes = await resolveGeometryExtensions(
                combinedPackagedBytes,
                "combined.glb",
            );
            const combinedResolved = readGlbFixture(combinedResolvedBytes);
            const combinedAccessor = (
                combinedResolved.document.accessors as Array<{
                    bufferView: number;
                    byteOffset: number;
                    componentType: number;
                    normalized: boolean;
                    sparse?: unknown;
                }>
            )[0]!;
            assert.equal(combinedAccessor.sparse, undefined);
            assert.equal(combinedAccessor.componentType, 5126);
            assert.equal(combinedAccessor.normalized, false);
            assert.deepEqual(combinedResolved.document.extensionsUsed, []);
            assert.equal(
                combinedResolved.document.extensionsRequired,
                undefined,
            );
            const combinedView = (
                combinedResolved.document.bufferViews as Array<{
                    byteOffset: number;
                    byteLength: number;
                    extensions?: Record<string, unknown>;
                }>
            )[combinedAccessor.bufferView]!;
            assert.equal(combinedView.byteLength, 36);
            const overrideOffset =
                combinedView.byteOffset + combinedAccessor.byteOffset + 12;
            assert.deepEqual(
                [0, 1, 2].map((index) =>
                    combinedResolved.binary.readFloatLE(
                        overrideOffset + index * 4,
                    ),
                ),
                [100, -200, 300],
            );
            const combinedResolvedPath = join(
                directory,
                "combined-resolved.glb",
            );
            writeFileSync(
                combinedResolvedPath,
                Buffer.from(combinedResolvedBytes),
            );
            const specialization = specializeGltf(
                parseGlbJson(combinedResolvedPath),
                "combined-resolved.glb",
            );
            assert.deepEqual(specialization.extensionsUsed, []);
            assert.equal(specialization.renderItems.length, 1);
            assert.equal(specialization.renderItems[0]!.triangleCount, 1);

            // A fresh process starts with both caches empty. Two concurrent
            // requests share one failing artifact fetch; the guarded cache
            // eviction then lets two concurrent retries share one success.
            const retryFixture = join(directory, "retry.glb");
            writeFileSync(retryFixture, glb);
            // The pin's decoder glue, through the download cache that owns it.
            const decoderArtifact = join(directory, "meshopt_decoder.js");
            writeFileSync(
                decoderArtifact,
                await downloadCached(
                    `${pinnedLabPublicUrl()}meshopt_decoder.js`,
                ),
            );
            const geometryResolverModule = new URL(
                "./glb-fixture.js",
                import.meta.url,
            ).href;
            const retryScript = `
                import assert from "node:assert/strict";
                import { readFileSync } from "node:fs";

                const { resolveGeometryExtensions } = await import(
                    process.env.BBLITE_TEST_GEOMETRY_RESOLVER_MODULE
                );
                const fixture = readFileSync(
                    process.env.BBLITE_TEST_MESHOPT_FIXTURE
                );
                const artifact = readFileSync(
                    process.env.BBLITE_TEST_MESHOPT_ARTIFACT
                );
                let attempts = 0;
                globalThis.fetch = async () => {
                    attempts++;
                    return attempts === 1
                        ? new Response("unavailable", { status: 503 })
                        : new Response(artifact);
                };
                const failed = await Promise.allSettled([
                    resolveGeometryExtensions(fixture, "concurrent-a.glb"),
                    resolveGeometryExtensions(fixture, "concurrent-b.glb"),
                ]);
                assert.deepEqual(
                    failed.map(({ status }) => status),
                    ["rejected", "rejected"]
                );
                assert.equal(attempts, 1);
                const retried = await Promise.all([
                    resolveGeometryExtensions(fixture, "retry-a.glb"),
                    resolveGeometryExtensions(fixture, "retry-b.glb"),
                ]);
                assert.equal(attempts, 2);
                assert.equal(retried.length, 2);
            `;
            const retry = spawnSync(
                process.execPath,
                ["--input-type=module", "--eval", retryScript],
                {
                    cwd: directory,
                    encoding: "utf8",
                    env: {
                        ...process.env,
                        BBLITE_TEST_GEOMETRY_RESOLVER_MODULE:
                            geometryResolverModule,
                        BBLITE_TEST_MESHOPT_FIXTURE: retryFixture,
                        BBLITE_TEST_MESHOPT_ARTIFACT: decoderArtifact,
                    },
                    maxBuffer: 1024 * 1024,
                    windowsHide: true,
                },
            );
            assert.equal(
                retry.status,
                0,
                `meshopt retry child failed:\n${retry.stdout}\n${retry.stderr}`,
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    } finally {
        if (previous) {
            Object.defineProperty(globalThis, "MeshoptDecoder", previous);
        } else {
            delete decoderGlobal.MeshoptDecoder;
        }
    }
});

test("rejects a malformed meshopt fallback buffer before packaging", async () => {
    const directory = mkdtempSync(
        join(tmpdir(), "bblitec-gltf-meshopt-invalid-"),
    );
    try {
        writeFileSync(join(directory, "compressed.bin"), Buffer.from([1]));
        writeFileSync(
            join(directory, "scene.gltf"),
            JSON.stringify({
                asset: { version: "2.0" },
                extensionsUsed: ["EXT_meshopt_compression"],
                extensionsRequired: ["EXT_meshopt_compression"],
                buffers: [
                    { uri: "compressed.bin", byteLength: 1 },
                    {
                        byteLength: 4,
                        extensions: {
                            EXT_meshopt_compression: { fallback: true },
                        },
                    },
                ],
                bufferViews: [{ buffer: 1, byteOffset: 0, byteLength: 4 }],
            }),
        );

        await assert.rejects(
            packageGltf("scene.gltf", directory),
            /fallback buffer 1 is referenced by bufferView 0 without EXT_meshopt_compression/,
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("rejects a URI-less meshopt fallback absent from extensionsUsed", async () => {
    const directory = mkdtempSync(join(tmpdir(), "bblitec-gltf-meshopt-used-"));
    try {
        writeFileSync(join(directory, "compressed.bin"), Buffer.from([1]));
        writeFileSync(
            join(directory, "scene.gltf"),
            JSON.stringify({
                asset: { version: "2.0" },
                extensionsRequired: ["EXT_meshopt_compression"],
                buffers: [
                    { uri: "compressed.bin", byteLength: 1 },
                    { byteLength: 4 },
                ],
                bufferViews: [
                    {
                        buffer: 1,
                        byteOffset: 0,
                        byteLength: 4,
                        extensions: {
                            EXT_meshopt_compression: {
                                buffer: 0,
                                byteOffset: 0,
                                byteLength: 1,
                                byteStride: 4,
                                count: 1,
                                mode: "ATTRIBUTES",
                            },
                        },
                    },
                ],
            }),
        );

        await assert.rejects(
            packageGltf("scene.gltf", directory),
            /must be listed in extensionsUsed/,
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("rejects invalid meshopt fallback and compressed source ranges", async () => {
    const directory = mkdtempSync(
        join(tmpdir(), "bblitec-gltf-meshopt-range-"),
    );
    try {
        writeFileSync(join(directory, "compressed.bin"), Buffer.from([1]));
        const document = {
            asset: { version: "2.0" },
            extensionsUsed: ["EXT_meshopt_compression"],
            extensionsRequired: ["EXT_meshopt_compression"],
            buffers: [
                { uri: "compressed.bin", byteLength: 1 },
                { byteLength: 4 },
            ],
            bufferViews: [
                {
                    buffer: 1,
                    byteOffset: -1,
                    byteLength: 4,
                    extensions: {
                        EXT_meshopt_compression: {
                            buffer: 0,
                            byteOffset: 0,
                            byteLength: 1,
                            byteStride: 4,
                            count: 1,
                            mode: "ATTRIBUTES",
                        },
                    },
                },
            ],
        };
        writeFileSync(join(directory, "scene.gltf"), JSON.stringify(document));
        await assert.rejects(
            packageGltf("scene.gltf", directory),
            /bufferView 0 byteOffset must be a non-negative integer/,
        );

        document.bufferViews[0]!.byteOffset = 0;
        document.bufferViews[0]!.extensions.EXT_meshopt_compression.byteOffset = 1;
        writeFileSync(join(directory, "scene.gltf"), JSON.stringify(document));
        await assert.rejects(
            packageGltf("scene.gltf", directory),
            /source range on bufferView 0 exceeds buffer 0/,
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("embeds an external image referenced by a GLB beside that GLB", async () => {
    const directory = mkdtempSync(join(tmpdir(), "bblitec-glb-package-"));
    try {
        mkdirSync(join(directory, "models", "Textures"), { recursive: true });
        writeFileSync(
            join(directory, "models", "scene.glb"),
            buildGlb(
                {
                    asset: { version: "2.0" },
                    buffers: [{ byteLength: 4 }],
                    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }],
                    images: [{ uri: "Textures/color.png", name: "color" }],
                    textures: [{ source: 0 }],
                },
                Buffer.from([1, 2, 3, 4]),
            ),
        );
        writeFileSync(
            join(directory, "models", "Textures", "color.png"),
            Buffer.from([5, 6, 7]),
        );

        const packaged = readGlbFixture(
            await packageGltf("models/scene.glb", directory),
        );
        assert.deepEqual(packaged.document.bufferViews, [
            { buffer: 0, byteOffset: 0, byteLength: 4 },
            { buffer: 0, byteOffset: 4, byteLength: 3 },
        ]);
        assert.deepEqual(packaged.document.images, [
            { name: "color", bufferView: 1, mimeType: "image/png" },
        ]);
        assert.deepEqual(
            [...packaged.binary.subarray(0, 7)],
            [1, 2, 3, 4, 5, 6, 7],
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("drops the texture transforms the pinned basisu extension never composes", async (t) => {
    try {
        resolveBrowserPath();
    } catch {
        t.skip("Chromium is unavailable.");
        return;
    }
    const directory = mkdtempSync(join(tmpdir(), "bblitec-basisu-transform-"));
    const transform = { KHR_texture_transform: { offset: [0.5, 0] } };
    const decoder = new TextEncoder().encode(`globalThis.KTX2DECODER={
        MSCTranscoder:{},WASMMemoryManager:{},Palette:{},
        KTX2Decoder:class {async decode(){
            return {transcodedFormat:36492,mipmaps:[{width:4,height:4,data:new Uint8Array(16)}]};
        }}
    };`);
    try {
        writeFileSync(
            join(directory, "scene.gltf"),
            JSON.stringify({
                asset: { version: "2.0" },
                extensionsUsed: ["KHR_texture_basisu", "KHR_texture_transform"],
                images: [{ uri: "a.ktx2" }],
                textures: [
                    { extensions: { KHR_texture_basisu: { source: 0 } } },
                ],
                materials: [
                    {
                        pbrMetallicRoughness: {
                            baseColorTexture: {
                                index: 0,
                                extensions: transform,
                            },
                        },
                    },
                ],
            }),
        );
        writeFileSync(join(directory, "a.ktx2"), new Uint8Array([1, 2, 3]));
        const decoders = prepareAssetDecoders(
            {
                ktx2: {
                    javascript: "decoder.js",
                    wasmUrls: { Palette: { WasmModuleURL: "palette.wasm" } },
                },
            },
            async (source) =>
                source.endsWith(".js") ? decoder : new Uint8Array([0]),
        );
        const { document } = readGlbFixture(
            await packageGltf("scene.gltf", directory, false, [], decoders),
        );
        // Upstream deletes the textureInfo before its transform hook runs.
        assert.deepEqual(document.materials, [
            { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
        ]);
        assert.deepEqual(document.extensionsUsed, ["KHR_texture_transform"]);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("routes KHR_texture_basisu through the executed pinned extension", async () => {
    const directory = mkdtempSync(join(tmpdir(), "bblitec-basisu-route-"));
    const basisu = (source: number): Record<string, unknown> => ({
        extensions: { KHR_texture_basisu: { source } },
    });
    const refuses = async (
        materials: unknown[],
        textures: unknown[],
        pattern: RegExp,
    ): Promise<void> => {
        writeFileSync(
            join(directory, "scene.gltf"),
            JSON.stringify({
                asset: { version: "2.0" },
                extensionsUsed: ["KHR_texture_basisu"],
                images: [{ uri: "a.ktx2" }, { uri: "b.ktx2" }],
                textures,
                materials,
            }),
        );
        await assert.rejects(packageGltf("scene.gltf", directory), pattern);
    };
    try {
        // Separate metallic-roughness and occlusion images take the pin's
        // composite arm, which decodes to RGBA.
        await refuses(
            [
                {
                    pbrMetallicRoughness: {
                        metallicRoughnessTexture: { index: 0 },
                    },
                    occlusionTexture: { index: 1 },
                },
            ],
            [basisu(0), basisu(1)],
            /OffscreenCanvas/,
        );
        // Specular slots route through setPbrMetallicReflectance.
        await refuses(
            [
                {
                    extensions: {
                        KHR_materials_specular: {
                            specularTexture: { index: 0 },
                        },
                    },
                },
            ],
            [basisu(0)],
            /setPbrMetallicReflectance/,
        );
        // The pin forwards a texCoord for occlusion alone.
        await refuses(
            [
                {
                    pbrMetallicRoughness: {
                        baseColorTexture: { index: 0, texCoord: 1 },
                    },
                },
            ],
            [basisu(0)],
            /baseColorTexture at texCoord 1/,
        );
        // A basisu texture no redirected slot reaches keeps no source.
        await refuses(
            [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
            [basisu(0), basisu(1)],
            /texture 1, which no slot/,
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("preserves unreferenced embedded KTX2 images and extracts them from GLB binary chunks", async () => {
    const directory = mkdtempSync(
        join(tmpdir(), "bblitec-glb-unreferenced-ktx2-"),
    );
    try {
        const ktx2Magic = Buffer.from([
            0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a,
            0x0a, 0x01, 0x02, 0x03, 0x04,
        ]);
        const pngHeader = Buffer.from([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ]);
        const binary = Buffer.concat([pngHeader, ktx2Magic]);
        const glb = buildGlb(
            {
                asset: { version: "2.0" },
                buffers: [{ byteLength: binary.length }],
                bufferViews: [
                    { buffer: 0, byteOffset: 0, byteLength: pngHeader.length },
                    {
                        buffer: 0,
                        byteOffset: pngHeader.length,
                        byteLength: ktx2Magic.length,
                    },
                ],
                images: [
                    { name: "albedo", bufferView: 0, mimeType: "image/png" },
                    {
                        name: "extra_ground",
                        bufferView: 1,
                        mimeType: "image/ktx2",
                    },
                ],
                textures: [{ source: 0 }],
            },
            binary,
        );
        assert.equal(isGlb(glb), true);
        assert.equal(isGlb(pngHeader), false);
        const embedded = glbEmbeddedImages(glb);
        assert.equal(embedded.length, 2);
        assert.equal(embedded[1]!.member, "glb-image:1");
        assert.equal(isGlbImageMember(embedded[1]!.member), true);
        assert.equal(isGlbImageMember("textures/a.ktx2"), false);
        assert.deepEqual(
            Buffer.from(glbEmbeddedImage(glb, "glb-image:1", "scene.glb")),
            ktx2Magic,
        );

        // Unreferenced embedded KTX2 image (e.g. consumed via extras) passes packaging.
        writeFileSync(join(directory, "unreferenced.glb"), glb);
        const packaged = readGlbFixture(
            await packageGltf("unreferenced.glb", directory),
        );
        assert.equal((packaged.document.images as unknown[]).length, 2);

        // A plain (non-KHR_texture_basisu) texture referencing a KTX2 image still refuses.
        const referencedGlb = buildGlb(
            {
                asset: { version: "2.0" },
                buffers: [{ byteLength: binary.length }],
                bufferViews: [
                    { buffer: 0, byteOffset: 0, byteLength: pngHeader.length },
                    {
                        buffer: 0,
                        byteOffset: pngHeader.length,
                        byteLength: ktx2Magic.length,
                    },
                ],
                images: [
                    { name: "albedo", bufferView: 0, mimeType: "image/png" },
                    {
                        name: "bad_plain",
                        bufferView: 1,
                        mimeType: "image/ktx2",
                    },
                ],
                textures: [{ source: 0 }, { source: 1 }],
            },
            binary,
        );
        writeFileSync(join(directory, "referenced.glb"), referencedGlb);
        await assert.rejects(
            packageGltf("referenced.glb", directory),
            /carries KTX2 image 1 that no KHR_texture_basisu texture names/,
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
