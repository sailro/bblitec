import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import type { Feature } from "../src/compiler/types.js";
import type { JsonObject } from "../src/json-fields.js";
import { gpuMapModeConstants } from "../src/lowering/gpu-schema.js";
import { webgpuFlagNamespaces } from "../src/webgpu-flags.js";
import { readGlbFixture } from "./glb-fixture.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

interface TextureDefinition {
    width: number;
    height: number;
    pixels: number[];
    srgb?: boolean;
    /** The texel the glTF loader bakes a texture-less slot's factors to, which the record keeps as the slot's fallback. */
    baked?: true;
}
interface MaterialDefinition {
    name?: string;
    standard?: boolean;
    alpha?: number;
    metallicFactor?: number;
    roughnessFactor?: number;
    reflectance?: number;
    emissive?: number[];
    unlit?: number[];
    clearCoat?: boolean;
    diffuse?: number[];
    specularPower?: number;
    bumpLevel?: number;
    baseColorTexture?: TextureDefinition;
    ormTexture?: TextureDefinition;
    normalTexture?: TextureDefinition;
    bumpTexture?: TextureDefinition;
    renderTarget?: boolean;
    extras?: JsonValue;
}
interface GeometryDefinition {
    positions: number[];
    normals: number[];
    indices: number[];
    uvs?: number[];
    uvs2?: number[];
    tangents?: number[];
    colors?: number[];
}
interface Placement {
    name?: string;
    position?: number[];
    rotation?: number[];
    scaling?: number[];
    parent?: number;
}
interface SceneDefinition {
    nodes?: (Placement & { matrix?: number[] })[];
    materials?: MaterialDefinition[];
    meshes?: (Placement & {
        geometry: GeometryDefinition;
        material?: number;
        topology?: number;
        skinned?: boolean;
        thinInstances?: number;
        loadedHierarchy?: boolean;
        providerParent?: boolean;
        /** `_cpuGpuIndices`: updated geometry, or a mesh made while recovery captures. */
        gpuIndices?: boolean;
    })[];
    lights?: {
        kind: "hemispheric" | "directional" | "point" | "spot";
        name?: string;
        position?: number[];
        direction?: number[];
        angle?: number;
        exponent?: number;
        intensity?: number;
        diffuse?: number[];
        range?: number;
        parent?: number;
    }[];
    camera?: {
        alpha: number;
        beta: number;
        radius: number;
        target?: number[];
        farPlane?: number;
        orthoHalfHeight?: number;
        parented?: boolean;
    };
    animationGroup?: string;
}

type JsonValue =
    | string
    | number
    | boolean
    | null
    | readonly JsonValue[]
    | { readonly [key: string]: JsonValue };

/** What the exporters write: the document, and each accessor's numbers. */
interface Exported {
    document: JsonObject;
    accessors: number[][];
}

const features: readonly Feature[] = [
    "export:gltf",
    "platform:web-objects",
    "renderer:scene",
    "camera:arc-rotate",
    "light:directional",
    "light:hemispheric",
    "light:point",
    "light:spot",
    "material:pbr",
    "material:standard",
    "mesh:transform-node",
    "mesh:parenting",
    "scene:node-transforms",
];

/** A device that keeps buffers and textures in memory, enough for the pinned exporter to read back. */
function memoryDevice(): object {
    const buffer = ({ size }: { size: number }) => {
        const bytes = new ArrayBuffer(size);
        return {
            size,
            bytes,
            getMappedRange: () => bytes,
            mapAsync: () => Promise.resolve(),
            unmap: () => undefined,
            destroy: () => undefined,
        };
    };
    interface Texture {
        width: number;
        height: number;
        texels: Uint8Array;
    }
    return {
        limits: {},
        createBuffer: buffer,
        createSampler: () => ({}),
        createTexture: (descriptor: {
            size: { width: number; height: number };
            format: string;
            usage: number;
        }) => {
            const { width, height } = descriptor.size;
            return {
                width,
                height,
                depthOrArrayLayers: 1,
                dimension: "2d",
                sampleCount: 1,
                format: descriptor.format,
                // Copyable, so the exporter reads it back without a render pass.
                usage: descriptor.usage | 1,
                texels: new Uint8Array(width * height * 4),
                createView: () => ({}),
                destroy: () => undefined,
            };
        },
        createCommandEncoder: () => ({
            copyTextureToBuffer: (
                { texture }: { texture: Texture },
                target: { buffer: { bytes: ArrayBuffer }; bytesPerRow: number },
            ) => {
                for (let y = 0; y < texture.height; y++)
                    new Uint8Array(target.buffer.bytes).set(
                        texture.texels.subarray(
                            y * texture.width * 4,
                            (y + 1) * texture.width * 4,
                        ),
                        y * target.bytesPerRow,
                    );
            },
            finish: () => ({}),
        }),
        pushErrorScope: () => undefined,
        popErrorScope: () => Promise.resolve(null),
        queue: {
            submit: () => undefined,
            writeBuffer: () => undefined,
            writeTexture: (
                { texture }: { texture: Texture },
                pixels: Uint8Array,
            ) => texture.texels.set(pixels),
        },
    };
}

/** The pinned exporter's file for a scene. */
async function pinnedExport(
    definition: SceneDefinition,
): Promise<{ glb: Uint8Array; warnings: string[] }> {
    Object.assign(globalThis, {
        ...webgpuFlagNamespaces,
        GPUMapMode: {
            READ: gpuMapModeConstants.get("GPUMapMode.READ"),
            WRITE: gpuMapModeConstants.get("GPUMapMode.WRITE"),
        },
    });
    const lite = await import("@babylonjs/lite");
    const engine = lite.createNullEngine();
    Object.assign(engine, { _device: memoryDevice() });
    type Triple = [number, number, number];
    const triple = (value: number[] | undefined, fallback: Triple): Triple =>
        (value as Triple | undefined) ?? fallback;
    const nodes = (definition.nodes ?? []).map((node) => {
        const [x, y, z] = triple(node.position, [0, 0, 0]);
        const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
        const [sx, sy, sz] = triple(node.scaling, [1, 1, 1]);
        const made = lite.createTransformNode(
            node.name ?? "",
            x,
            y,
            z,
            qx,
            qy,
            qz,
            qw,
            sx,
            sy,
            sz,
        );
        if (node.matrix)
            Object.assign(made, {
                _localMatrix: new Float32Array(node.matrix),
            });
        return made;
    });
    const texture = (from: TextureDefinition | undefined) =>
        from &&
        lite.createTexture2DFromPixels(
            engine,
            new Uint8Array(from.pixels),
            from.width,
            from.height,
            { srgb: from.srgb ?? false },
        );
    const materials = (definition.materials ?? []).map((from) => {
        const made = pinnedMaterial(from);
        if (from.extras !== undefined)
            Object.assign(made, {
                metadata: { gltf: { extras: from.extras } },
            });
        return made;
    });
    function pinnedMaterial(from: MaterialDefinition) {
        if (from.standard) {
            const material = lite.createStandardMaterial();
            material.name = from.name ?? "";
            material.alpha = from.alpha ?? 1;
            material.diffuseColor = triple(from.diffuse, [1, 1, 1]);
            if (from.specularPower !== undefined)
                material.specularPower = from.specularPower;
            if (from.bumpLevel !== undefined)
                material.bumpLevel = from.bumpLevel;
            const base = texture(from.baseColorTexture);
            if (base) material.diffuseTexture = base;
            const bump = texture(from.bumpTexture);
            if (bump) Object.assign(material, { _bumpTexture: bump });
            return material;
        }
        const base = texture(from.baseColorTexture);
        const orm = texture(from.ormTexture);
        const normal = texture(from.normalTexture);
        const material = lite.createPbrMaterial({
            metallicFactor: from.metallicFactor ?? 1,
            roughnessFactor: from.roughnessFactor ?? 1,
            alpha: from.alpha ?? 1,
            ...(base ? { baseColorTexture: base } : {}),
            ...(orm ? { ormTexture: orm } : {}),
            ...(normal ? { normalTexture: normal } : {}),
        });
        material.name = from.name ?? "";
        if (from.emissive)
            lite.setPbrEmissive(material, triple(from.emissive, [0, 0, 0]));
        if (from.unlit)
            lite.setPbrUnlit(material, triple(from.unlit, [1, 1, 1]));
        return material;
    }
    const meshes = (definition.meshes ?? []).map((from) => {
        const { geometry } = from;
        const lane = (values: number[] | undefined) =>
            values && new Float32Array(values);
        const mesh = lite.createMeshFromData(
            engine,
            from.name ?? "",
            new Float32Array(geometry.positions),
            new Float32Array(geometry.normals),
            new Uint32Array(geometry.indices),
            lane(geometry.uvs),
            lane(geometry.uvs2),
            lane(geometry.tangents),
            lane(geometry.colors),
        );
        mesh.position.set(...triple(from.position, [0, 0, 0]));
        const [qx, qy, qz, qw] = from.rotation ?? [0, 0, 0, 1];
        mesh.rotationQuaternion.set(qx!, qy!, qz!, qw!);
        mesh.scaling.set(...triple(from.scaling, [1, 1, 1]));
        if (from.material !== undefined)
            mesh.material = materials[from.material]!;
        if (from.parent !== undefined) {
            mesh.parent = nodes[from.parent]!;
            nodes[from.parent]!.children.push(mesh);
        }
        Object.assign(mesh, {
            ...(from.topology === undefined
                ? {}
                : { _topology: from.topology }),
            ...(from.skinned ? { skeleton: {} } : {}),
            ...(from.gpuIndices
                ? { _cpuGpuIndices: new Uint32Array(geometry.indices) }
                : {}),
            ...(from.thinInstances === undefined
                ? {}
                : { thinInstances: { count: from.thinInstances } }),
        });
        return mesh;
    });
    const lights = (definition.lights ?? []).map((from) => {
        const position = triple(from.position, [0, 0, 0]);
        const direction = triple(from.direction, [0, -1, 0]);
        const intensity = from.intensity ?? 1;
        const light =
            from.kind === "hemispheric"
                ? lite.createHemisphericLight(direction, intensity)
                : from.kind === "directional"
                  ? lite.createDirectionalLight(direction, intensity)
                  : from.kind === "point"
                    ? lite.createPointLight(position, intensity)
                    : lite.createSpotLight(
                          position,
                          direction,
                          from.angle ?? 1,
                          from.exponent ?? 1,
                          intensity,
                      );
        if (from.name !== undefined) light.name = from.name;
        if (from.diffuse)
            Object.assign(light, { diffuse: triple(from.diffuse, [1, 1, 1]) });
        if (from.range !== undefined)
            Object.assign(light, { range: from.range });
        if (from.parent !== undefined) light.parent = nodes[from.parent]!;
        return light;
    });
    const { camera: view } = definition;
    const [x, y, z] = triple(view?.target, [0, 0, 0]);
    const camera =
        view &&
        lite.createArcRotateCamera(view.alpha, view.beta, view.radius, {
            x,
            y,
            z,
        });
    if (camera && view.farPlane !== undefined) camera.farPlane = view.farPlane;
    if (camera && view.orthoHalfHeight !== undefined)
        lite.enableOrthographicCamera(camera, {
            halfHeight: view.orthoHalfHeight,
        });
    const scene = {
        meshes,
        lights,
        camera: camera ?? null,
        animationGroups: [],
        surface: { engine, canvas: { width: 800, height: 600 } },
    };
    const warnings: string[] = [];
    const { warn } = console;
    console.warn = (message: string) => warnings.push(message);
    try {
        const blob = await lite.exportSceneAsGlb(
            scene as unknown as Parameters<typeof lite.exportSceneAsGlb>[0],
        );
        return { glb: new Uint8Array(await blob.arrayBuffer()), warnings };
    } finally {
        console.warn = warn;
    }
}

/** The document, without the byte layout its PNG encoder decides. */
function exported(glb: Uint8Array): Exported {
    const { document: json, binary } = readGlbFixture(glb);
    const document = json as JsonObject & {
        images?: { bufferView: number }[];
        bufferViews: { byteOffset?: number; byteLength: number }[];
        accessors?: {
            bufferView: number;
            componentType: number;
            count: number;
            type: string;
        }[];
    };
    const accessors = (document.accessors ?? []).map((accessor) => {
        const view = document.bufferViews[accessor.bufferView]!;
        const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type]!;
        const Lane = {
            5126: Float32Array,
            5123: Uint16Array,
            5125: Uint32Array,
        }[accessor.componentType]!;
        const start = view.byteOffset ?? 0;
        return [
            ...new Lane(
                new Uint8Array(binary.subarray(start, start + view.byteLength))
                    .buffer,
                0,
                accessor.count * width,
            ),
        ];
    });
    // Two PNG encoders, two lengths: what they decide is where the views
    // behind an image start.
    if (document.images) {
        for (const { bufferView } of document.images)
            document.bufferViews[bufferView]!.byteLength = 0;
        for (const view of document.bufferViews) delete view.byteOffset;
        delete document.buffers;
    }
    return { document, accessors };
}

/** Structural equality at the native records' float32 width. */
function assertSame(actual: JsonValue, expected: JsonValue, at: string): void {
    if (typeof actual === "number" && typeof expected === "number") {
        assert.ok(
            Math.abs(actual - expected) <=
                1e-6 * Math.max(1, Math.abs(expected)),
            `${at}: ${actual} is not ${expected}`,
        );
        return;
    }
    if (
        actual === null ||
        expected === null ||
        typeof actual !== "object" ||
        typeof expected !== "object"
    ) {
        assert.equal(actual, expected, at);
        return;
    }
    assert.deepEqual(
        Object.keys(actual).sort(),
        Object.keys(expected).sort(),
        at,
    );
    for (const [key, value] of Object.entries(expected))
        assertSame(
            (actual as Record<string, JsonValue>)[key]!,
            value,
            `${at}.${key}`,
        );
}

type Native = { glb: number[]; error?: never } | { error: string };

function nativeExport(scenes: readonly SceneDefinition[]): Native[] {
    const directory = resolve("artifacts", "gltf-exporter");
    mkdirSync(directory, { recursive: true });
    const path = join(directory, `${scenes.length}.json`);
    writeFileSync(path, JSON.stringify(scenes));
    return runNativeFixture(tools!, "gltf-exporter-check", {
        upstream: {
            features,
            sources: [
                "camera_arc_rotate.cpp",
                "camera_math.cpp",
                "export_gltf.cpp",
                "light_directional.cpp",
                "light_hemispheric.cpp",
                "light_point.cpp",
                "light_spot.cpp",
                "material_pbr.cpp",
                "material_standard.cpp",
                "renderer_plan.cpp",
                "scene_core.cpp",
                "thin_instance_api.cpp",
            ],
        },
        flags: ["/DBBLITE_HAS_IMAGE_DECODER=1"],
        sources: ["native/src/pal_image.cpp"],
        libraries: ["SDL3.lib", "SDL3_image.lib"],
        args: [path],
    })
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line) as Native);
}

const triangle: GeometryDefinition = {
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, -1, 0, 0.6, -0.8, 0, 0, -2],
    indices: [0, 1, 2],
};
const quad: GeometryDefinition = {
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0.5],
    normals: [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1],
    indices: [0, 1, 2, 3],
    uvs: [0, 0, 1, 0, 0, 1, 1, 1],
    uvs2: [0, 0.5, 1, 0, 0, 1, 0.25, 1],
    tangents: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, -1, 0, 3, 0, 1],
    colors: [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 0.5],
};
const checker: TextureDefinition = {
    width: 2,
    height: 2,
    pixels: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 90, 200, 128],
};
const texel = (pixels: number[]): TextureDefinition => ({
    width: 1,
    height: 1,
    pixels,
});

const scenes: Record<string, SceneDefinition> = {
    "a perspective camera, every punctual light and core materials": {
        camera: { alpha: -1, beta: 1.2, radius: 3, target: [0.5, 0, 1] },
        materials: [
            {
                name: "bright",
                metallicFactor: 0.25,
                roughnessFactor: 0.5,
                emissive: [2, 1, 0],
                extras: { tag: "bright", nested: [1, null, true] },
            },
            { name: "flat", unlit: [0.5, 1, 1], alpha: 0.5 },
            {
                name: "mirror",
                standard: true,
                specularPower: 0,
                extras: "polished",
            },
            { name: "black", emissive: [0, 0, 0], metallicFactor: 2 },
        ],
        meshes: [
            { name: "a", geometry: triangle, material: 0 },
            {
                name: "b",
                geometry: triangle,
                material: 1,
                position: [1, 2, 3],
                rotation: [0, 0.6, 0, 0.8],
                scaling: [2, 1, 1],
            },
            { name: "c", geometry: triangle, material: 2 },
            { name: "d", geometry: triangle, material: 3, gpuIndices: true },
        ],
        lights: [
            { kind: "hemispheric", direction: [0, 1, 0] },
            {
                kind: "directional",
                name: "sun",
                direction: [0, -1, 1],
                intensity: 2,
            },
            {
                kind: "point",
                position: [1, 2, 3],
                diffuse: [2, 1, 0.5],
                range: 10,
            },
            {
                kind: "spot",
                position: [0, 4, 0],
                direction: [0, -1, 0.5],
                angle: 1.2,
                exponent: 2,
            },
            { kind: "spot", position: [0, 4, 0], angle: 4 },
        ],
    },
    "an orthographic camera and content under nodes": {
        camera: {
            alpha: 2,
            beta: 1,
            radius: 5,
            farPlane: 1e6,
            orthoHalfHeight: 2,
        },
        nodes: [
            {
                name: "holder",
                position: [1, 2, 3],
                rotation: [0, 0.6, 0, 0.8],
                scaling: [1, 1, -1],
            },
            {
                name: "matrix",
                matrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1],
            },
            {
                name: "sheared",
                matrix: [1, 0, 0, 0, 0.7, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            },
            { name: "lamp" },
        ],
        meshes: [
            { name: "folded", geometry: triangle, parent: 0 },
            {
                name: "child",
                geometry: triangle,
                parent: 0,
                position: [0, 1, 0],
            },
            { name: "fixed", geometry: triangle, parent: 1 },
            { name: "leaning", geometry: triangle, parent: 2 },
        ],
        lights: [
            {
                kind: "directional",
                name: "held",
                direction: [0, 0, -1],
                parent: 3,
            },
            { kind: "point", name: "bulb", position: [0, 1, 2], parent: 0 },
            { kind: "spot", direction: [1, 0, 0], parent: 0 },
        ],
    },
    "every attribute, topology and texture slot": {
        materials: [
            {
                name: "textured",
                baseColorTexture: checker,
                ormTexture: texel([128, 64, 255, 255]),
                normalTexture: checker,
            },
            {
                name: "folded",
                baseColorTexture: { ...texel([10, 200, 90, 255]), srgb: true },
                ormTexture: texel([255, 64, 128, 255]),
                roughnessFactor: 0.5,
            },
            {
                name: "loaded white",
                ormTexture: { ...texel([255, 255, 255, 255]), baked: true },
                metallicFactor: 0.3,
                roughnessFactor: 0.7,
            },
            {
                name: "bumpy",
                standard: true,
                diffuse: [0.5, 0.25, 1],
                baseColorTexture: checker,
                bumpTexture: checker,
                bumpLevel: 0.5,
            },
        ],
        meshes: [
            { name: "strip", geometry: quad, topology: 4, material: 0 },
            { name: "points", geometry: quad, topology: 1, material: 1 },
            { name: "lines", geometry: quad, topology: 2 },
            { name: "linestrip", geometry: quad, topology: 3 },
            { name: "loaded", geometry: triangle, material: 2 },
            { name: "zero uv", geometry: triangle, material: 3 },
            { name: "skinned", geometry: triangle, skinned: true },
            { name: "no instance", geometry: triangle, thinInstances: 0 },
        ],
    },
};

test(
    "exportSceneAsGlb writes the pinned exporter's document",
    { skip: !tools },
    async (t) => {
        const definitions = Object.values(scenes);
        const native = nativeExport(definitions);
        for (const [index, name] of Object.keys(scenes).entries())
            await t.test(name, async () => {
                const pinned = await pinnedExport(definitions[index]!);
                const result = native[index]!;
                assert.equal(result.error, undefined);
                const actual = exported(
                    new Uint8Array((result as { glb: number[] }).glb),
                );
                const expected = exported(pinned.glb);
                assertSame(
                    actual.document as JsonValue,
                    expected.document as JsonValue,
                    "document",
                );
                assertSame(actual.accessors, expected.accessors, "accessors");
            });
    },
);

test(
    "exportSceneAsGlb refuses by name what the native exporter does not write",
    { skip: !tools },
    () => {
        const mesh = (
            change: Partial<NonNullable<SceneDefinition["meshes"]>[number]>,
        ): SceneDefinition => ({
            meshes: [{ name: "a", geometry: triangle, ...change }],
        });
        const made = (material: MaterialDefinition): SceneDefinition => ({
            ...mesh({ material: 0 }),
            materials: [{ name: "m", ...material }],
        });
        const refusals: readonly (readonly [SceneDefinition, string])[] = [
            [
                { animationGroup: "walk" },
                'glTF animation groups (group "walk")',
            ],
            [mesh({ thinInstances: 2 }), 'thin instances (mesh "a")'],
            [
                mesh({ loadedHierarchy: true }),
                'a loaded mesh whose node hierarchy the program does not keep (mesh "a")',
            ],
            [
                mesh({ providerParent: true }),
                'a mesh parented to a camera, a light or another non-node object (mesh "a")',
            ],
            [
                made({ clearCoat: true }),
                'KHR_materials_clearcoat (material "m")',
            ],
            [made({ reflectance: 0.1 }), 'KHR_materials_ior (material "m")'],
            [
                made({ renderTarget: true }),
                "a texture whose texels are only on the GPU (a render target, compressed or floating-point texture)",
            ],
            [
                { camera: { alpha: 0, beta: 1, radius: 1, parented: true } },
                "a scene camera parented to a loaded node",
            ],
        ];
        assert.deepEqual(
            nativeExport(refusals.map(([definition]) => definition)),
            refusals.map(([, content]) => ({
                error: `exportSceneAsGlb does not support ${content}.`,
            })),
        );
    },
);
