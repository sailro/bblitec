import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import type { JsonObject } from "../src/json-fields.js";
import {
    packageGltfMeshPlan,
    packagedGltfMeshPlan,
} from "../src/gltf-mesh-plan.js";
import { GLTF_MESH_PLAN } from "../src/gltf-document.js";
import { asRecords } from "../src/json-fields.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { writeGlbFixture } from "./glb-fixture.js";
import { readPackedGltfAttribute } from "./gltf-mesh-fixture.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const half = Math.fround(Math.SQRT1_2);
/** Three keys per channel: LINEAR but for the rotations, which are STEP. */
interface Channel {
    node: number;
    path: string;
    keys: number[][];
}
const channels: Channel[] = [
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
function lamps(
    channels: readonly Channel[],
    times: readonly number[],
): { document: JsonObject; binary: Buffer } {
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
                    max: [times[2]!],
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
    const { document, binary } = lamps(channels, [0, 1, 2]);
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

/** A clip crossing zero near 16.6 s, where a Float32 pose tells times 1e-7 s apart. */
const drift: Channel = {
    node: 1,
    path: "translation",
    keys: [-16.5, -6.5, 3.5].map((x) => [x, 0, 0]),
};
const driftTimes = [0, 10, 20];
const driftRate = 30;

/** Where the pin's own group puts the drifting node after 1,000 ticks, then after a seek. */
async function pinnedDrift(): Promise<number[]> {
    // The package's modules read WebGPU's globals, which packaging installed.
    const pin = await import("@babylonjs/lite");
    const { evaluateSampler } = await importPinnedModule<{
        evaluateSampler: (
            sampler: object,
            time: number,
            stride: number,
            isQuat: boolean,
            out: Float32Array,
            offset: number,
        ) => void;
    }>("animation/evaluate.js");
    const sampler = {
        input: new Float32Array(driftTimes),
        output: new Float32Array(drift.keys.flat()),
        interpolation: 0 as const,
    };
    const rest = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0, rw: 1 };
    const [group] = pin.createAnimationGroups({
        clips: [
            {
                name: "drift",
                duration: 20,
                frameRate: driftRate,
                channels: [{ nodeIdx: 0, samplerIdx: 0, path: 0 }],
                samplers: [sampler],
            },
        ],
        nodes: [{ parentIdx: -1, ...rest, sx: 1, sy: 1, sz: 1 }],
        skeletons: [],
        morphBindings: [],
        nodeTargets: [],
        excludedNodeIndices: new Set(),
        nodeNames: ["carrier"],
    });
    const posed = (): number => {
        const out = new Float32Array(3);
        evaluateSampler(sampler, group!.currentTime, 3, false, out, 0);
        return out[0]!;
    };
    const manager = pin.createAnimationManager();
    pin.addAnimationGroups(manager, [group!]);
    for (let tick = 0; tick < 1000; ++tick)
        pin.updateAnimationManager(manager, 1000 / 60);
    const ticked = posed();
    pin.goToFrame(group!, 300);
    return [ticked, posed()];
}

const tools = optionalNativeFixtureTools();

test(
    "a loaded file's lights stand where the pin's clip puts them",
    { skip: !tools },
    async (t) => {
        const directory = resolve("artifacts/test-gltf-animated-lights");
        mkdirSync(directory, { recursive: true });
        const moving = lamps(channels, [0, 1, 2]);
        const path = join(directory, "lamps.glb");
        writeGlbFixture(
            path,
            moving.document,
            await packaged(moving.document, moving.binary),
        );
        const drifting = lamps([drift], driftTimes);
        const driftPath = join(directory, "drift.glb");
        const driftBytes = await packaged(drifting.document, drifting.binary);
        // The glTF parser gives a clip no rate; the group type carries one.
        const plan = drifting.document[GLTF_MESH_PLAN] as {
            animation: JsonObject;
        };
        asRecords(plan.animation.clips)[0]!.frameRate = driftRate;
        writeGlbFixture(driftPath, drifting.document, driftBytes);
        const lines = runNativeFixture(tools!, "gltf-animated-lights-check", {
            upstream: {
                features: [
                    "animation:gltf-groups",
                    "loader:gltf",
                    "material:pbr",
                    "renderer:scene",
                ],
                sources: [
                    "animation_group.cpp",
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
            args: [
                ...["load", path, "tick", "500", "tick", "750", "tick", "250"],
                ...["load", driftPath, "tick60", "1000", "frame", "300"],
            ],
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
        const zeroed = (values: number[]): number[] =>
            values.map((value) => value + 0);
        await t.test(
            "on animated nodes and under animated parents",
            async () => {
                const kinds = ["point", "directional", "spot"] as const;
                const expected = [];
                for (const time of [0.5, 1.25, 1.5])
                    expected.push(await pinnedLights(time));
                assert.deepEqual(
                    lines.slice(0, 3).map((lights) =>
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
                    (
                        expected as {
                            position: number[];
                            direction?: number[];
                        }[][]
                    ).map((lights) =>
                        lights.map((light) => ({
                            ...light,
                            position: zeroed(light.position),
                            direction:
                                light.direction && zeroed(light.direction),
                        })),
                    ),
                );
            },
        );
        // The loader's root mirrors X.
        const [ticked, sought] = lines
            .slice(3)
            .map((lights) => -lights[0]!.position[0]!);
        const [pinnedTicked, pinnedSought] = await pinnedDrift();
        await t.test("after 1,000 ticks of 1000 / 60 ms", () =>
            assert.equal(ticked, pinnedTicked),
        );
        await t.test("after a seek on a clip with its own frame rate", () =>
            assert.equal(sought, pinnedSought),
        );
    },
);
