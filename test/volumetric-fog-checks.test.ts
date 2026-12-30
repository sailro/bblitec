/**
 * What a fog refuses, dispatches and uploads each frame, against the pin's own
 * fog run over the same frames: every live input on either side of its limits,
 * and every block the passes read, to the bit.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
    buildConditionsEnvironment,
    buildsUnderConditions,
} from "../src/compiler-node-flags.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";
import {
    CAMERA,
    cppNumber,
    fogSource,
    matrix,
} from "./volumetric-fog-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

interface PinLight {
    lightType: string;
    intensity: number;
    range: number;
    angle: number;
    exponent: number;
    diffuse: number[];
    diffuseColor: number[];
    groundColor: number[];
    direction: { x: number; y: number; z: number };
    position: { x: number; y: number; z: number };
    shadowGenerator?: object | undefined;
}
interface PinCamera {
    nearPlane: number;
    farPlane: number;
    fov: number;
    viewport?: object;
    worldMatrix: Float32Array;
}
interface PinField {
    shader: string;
    uniformFloatCount: number;
    validate(): void;
    writeUniforms(data: Float32Array): void;
    isEmpty?(): boolean;
}
interface PinFog {
    [key: string]: unknown;
    albedo: number[];
    ambientRadiance: number[];
    sun: PinLight | null;
    _gpu: object | null;
    _phase: {
        enabled(): boolean;
        validate(): void;
        execute(): number;
    };
}
interface PinCluster {
    pointLights: Record<string, unknown>[];
    spotLights: Record<string, unknown>[];
    _version: number;
}
/** What a step edits on the pin's side. */
interface PinRig {
    fog: PinFog;
    camera: PinCamera;
    scene: Record<string, unknown> & { lights: PinLight[] };
    lights: PinLight[];
    ortho: Record<string, number | null>;
    cluster: PinCluster;
    /** The selected lights' and the clusters' `radianceScale`. */
    scales: { light: number; cluster: number };
    density: { value: number; empty: boolean; refused: boolean };
    color: { value: number; refused: boolean };
    emission: { value: number };
    environment: { intensity: number };
    farField: { maxOpacity: number; skyDistance: number };
    selfShadow: { strength: number };
}
type Edit = (rig: PinRig) => void;
interface Step {
    readonly name: string;
    readonly pin: Edit;
    readonly cpp: string;
    /** The pin's volume is replaced once its device answered, so its frame after this one is compared. */
    readonly replaces?: true;
}

/** A field taking each value in turn, then the one it had. */
const sweep = (
    name: string,
    set: (rig: PinRig, value: number) => void,
    cpp: string,
    values: readonly number[],
    restored: number,
): Step[] =>
    [...values, restored].map((value) => ({
        name: `${name} ${Object.is(value, -0) ? "-0" : value}`,
        pin: (rig) => {
            set(rig, value);
        },
        cpp: `${cpp} = ${cppNumber(value)};`,
    }));
const fogSweep = (
    name: string,
    cpp: string,
    values: readonly number[],
    restored: number,
): Step[] =>
    sweep(
        name,
        ({ fog }, value) => {
            fog[name] = value;
        },
        `fog.${cpp}`,
        values,
        restored,
    );
const step = (name: string, pin: Edit, cpp: string): Step => ({
    name,
    pin,
    cpp,
});
const STILL = step("still", () => {}, "");
const cameraMoved = (x: number): Step =>
    step(
        `camera at ${x}`,
        ({ camera }) => {
            (camera as unknown as { position: { x: number } }).position.x = x;
        },
        "",
    );

/** The lights a rig may hold, in the scene's order. */
type LightName = "sun" | "hemispheric" | "point" | "spot";
interface Variant {
    readonly name: string;
    readonly lights: readonly LightName[];
    /** The fog's options, in the pin's names and as native writes. */
    readonly options?: readonly [pin: object, cpp: string];
    readonly orthographic?: true;
    readonly density?: true;
    /** The extensions, in the order they are installed. */
    readonly extensions?: readonly (keyof typeof EXTENSIONS)[];
    readonly steps: readonly Step[];
}
const EXTENSIONS = {
    lights: `{
        std::vector<VolumetricFogLightEntry> entries;
        for (std::size_t index = 0; index < engine.lights.size(); ++index)
            entries.push_back({.light = LightHandle{static_cast<std::uint32_t>(index)},
                               .radiance_scale = [] { return light_scale; },
                               .falloff_physical = index % 2u == 1u});
        enable_volumetric_fog_lights(engine, handle, std::move(entries));
    }`,
    clusters:
        "enable_volumetric_fog_clustered_lights(engine, handle, ClusteredLightContainerHandle{0}, [] { return cluster_scale; }, false);",
    color: `enable_volumetric_fog_color_field(engine, handle, 4u, {
        .write_uniforms = [](float* data, std::size_t count) { std::fill_n(data, count, static_cast<float>(color_value)); },
        .validate = [] { if (color_refused) throw js::NamedError("Error", "no colour"); }});`,
    emission: `enable_volumetric_fog_emission_field(engine, handle, 4u, {
        .write_uniforms = [](float* data, std::size_t) { data[0] = static_cast<float>(emission_value); data[1] = data[2] = 0.0f; if (emission_value < 8.0) data[3] = 1.0f; }});`,
    environment:
        "enable_volumetric_fog_environment_ambient(engine, handle, 0.75);",
    farField:
        "enable_volumetric_fog_far_field(engine, handle, 0.75, std::numeric_limits<double>::infinity());",
    selfShadow:
        "enable_volumetric_fog_self_shadowing(engine, handle, 64.0, 40.0, 0.5, false);",
} as const;

const SUN_STEPS: readonly Step[] = [
    ...sweep(
        "sun intensity",
        ({ lights }, value) => {
            lights[0]!.intensity = value;
        },
        "engine.lights[0].intensity",
        [-1e-9, 0, NaN, 1e5, 1e300],
        2,
    ),
    ...sweep(
        "sun green",
        ({ lights }, value) => {
            lights[0]!.diffuse[1] = value;
        },
        "engine.lights[0].diffuse_color.g",
        [-1e-9, 0, Infinity],
        0.5,
    ),
    ...sweep(
        "sun direction x",
        ({ lights }, value) => {
            lights[0]!.direction.x = value;
        },
        "engine.lights[0].direction.x",
        [NaN, Infinity, 3, 0.1],
        0,
    ),
    ...sweep(
        "sun direction y",
        ({ lights }, value) => {
            lights[0]!.direction.y = value;
        },
        "engine.lights[0].direction.y",
        [0, 1e-8, 1.1e-8],
        -1,
    ),
];

const VARIANTS: readonly Variant[] = [
    {
        name: "sun and density",
        lights: ["sun"],
        density: true,
        extensions: ["farField"],
        steps: [
            STILL,
            ...fogSweep("density", "density", [-1e-9, 0, NaN, Infinity], 0.1),
            ...fogSweep("height", "height", [-1e300, Infinity, NaN], 0.5),
            ...fogSweep("heightFalloff", "height_falloff", [-1e-9, 1, NaN], 0),
            ...fogSweep("maxDensity", "max_density", [0, 1e-3, NaN], 1),
            ...fogSweep("maxDistance", "max_distance", [0, 1, 1.0001, NaN], 40),
            ...fogSweep("sunRadianceScale", "sun_radiance_scale", [-1, 0], 1),
            ...fogSweep(
                "temporalHistoryWeight",
                "temporal_history_weight",
                [-1e-9, 0, 0.99, 0.9900001, NaN],
                0.9,
            ),
            ...fogSweep(
                "anisotropy",
                "anisotropy",
                [-0.9500001, -0.95, 0.95, 0.9500001, NaN],
                0.5,
            ),
            ...[0, 2].flatMap((channel) =>
                sweep(
                    `albedo[${channel}]`,
                    ({ fog }, value) => {
                        fog.albedo[channel] = value;
                    },
                    `fog.albedo.${"rgb"[channel]}`,
                    [-1e-9, 0, 1, 1.0000001, NaN],
                    0.3,
                ),
            ),
            ...sweep(
                "ambientRadiance[1]",
                ({ fog }, value) => {
                    fog.ambientRadiance[1] = value;
                },
                "fog.ambient_radiance.g",
                [-1e-9, 0, 2, NaN],
                0.1,
            ),
            ...SUN_STEPS,
            ...sweep(
                "near plane",
                ({ camera }, value) => {
                    camera.nearPlane = value;
                },
                "engine.cameras[0].near_plane",
                [0, 1e-3, 39.999, 40, 50, NaN],
                CAMERA.nearPlane,
            ),
            ...sweep(
                "far plane",
                ({ camera }, value) => {
                    camera.farPlane = value;
                },
                "engine.cameras[0].far_plane",
                [1, 1.001, 20, Infinity],
                CAMERA.farPlane,
            ),
            ...sweep(
                "fov",
                ({ camera }, value) => {
                    camera.fov = value;
                },
                "engine.cameras[0].fov",
                [0, 1e-3, 3.14159, Math.PI, NaN],
                CAMERA.fov,
            ),
            ...[
                { x: 0, y: 0, width: 1, height: 1 },
                { x: 0.1, y: 0, width: 1, height: 1 },
                { x: 0, y: 0, width: 1, height: 0.5 },
                { x: 0, y: 0, width: 1, height: 1 },
            ].map((viewport) =>
                step(
                    `viewport ${JSON.stringify(viewport)}`,
                    ({ camera }) => {
                        camera.viewport = viewport;
                    },
                    `engine.cameras[0].viewport = NormalizedViewport{${viewport.x}, ${viewport.y}, ${viewport.width}, ${viewport.height}};`,
                ),
            ),
            ...sweep(
                "density uniform",
                ({ density }, value) => {
                    density.value = value;
                },
                "density_value",
                [3, NaN, 1e39],
                2,
            ),
            ...[true, false].map((refused) =>
                step(
                    `density refused ${refused}`,
                    ({ density }) => {
                        density.refused = refused;
                    },
                    `density_refused = ${refused};`,
                ),
            ),
            ...[true, false].flatMap((empty) => [
                step(
                    `density empty ${empty}`,
                    ({ density }) => {
                        density.empty = empty;
                    },
                    `density_empty = ${empty};`,
                ),
                STILL,
            ]),
            ...sweep(
                "far maxOpacity",
                ({ farField }, value) => {
                    farField.maxOpacity = value;
                },
                "fog.far_field_max_opacity",
                [-1e-9, 0, 1, 1.0000001, NaN],
                0.75,
            ),
            ...sweep(
                "skyDistance",
                ({ farField }, value) => {
                    farField.skyDistance = value;
                },
                "fog.far_field_sky_distance",
                [0, 1e-3, NaN],
                1e30,
            ),
            ...[true, false].map((installed) =>
                step(
                    `scene fog ${installed}`,
                    ({ scene }) => {
                        scene["fog"] = installed ? {} : null;
                    },
                    `scene.state->fog_mode = ${installed ? 1 : 0}.0f;`,
                ),
            ),
            ...(
                [
                    ["temporalReprojection", "temporal_reprojection"],
                    ["rayDistanceSampling", "ray_distance_sampling"],
                ] as const
            ).flatMap(([field, cpp]) =>
                [true, false].map((value) =>
                    step(
                        `${field} ${value}`,
                        ({ fog }) => {
                            fog[field] = value;
                        },
                        `fog.${cpp} = ${value};`,
                    ),
                ),
            ),
            ...[false, true].map((enabled) =>
                step(
                    `shadows ${enabled}`,
                    ({ fog }) => {
                        fog["shadowsEnabled"] = enabled;
                    },
                    `fog.shadows_enabled = ${enabled};`,
                ),
            ),
            ...(
                [
                    ["tileSize", "tile_size", [8, 1.5, 0, NaN, 16]],
                    ["depthSlices", "depth_slices", [32, 1.5, 0, 1e9, 64]],
                ] as const
            ).flatMap(([field, cpp, values]) =>
                values.map((value) => ({
                    ...step(
                        `${field} ${value}`,
                        ({ fog }) => {
                            fog[field] = value;
                        },
                        `fog.${cpp} = ${cppNumber(value)};`,
                    ),
                    replaces: true as const,
                })),
            ),
        ],
    },
    {
        name: "selected lights",
        lights: ["sun", "hemispheric", "point", "spot"],
        extensions: ["lights", "color", "emission", "environment"],
        steps: [
            STILL,
            ...sweep(
                "radianceScale",
                ({ scales }, value) => {
                    scales.light = value;
                },
                "light_scale",
                [-1e-9, 0, 3, NaN, 1e308],
                1,
            ),
            ...SUN_STEPS,
            ...sweep(
                "hemispheric ground",
                ({ lights }, value) => {
                    lights[1]!.groundColor[0] = value;
                },
                "engine.lights[1].ground_color.r",
                [-1e-9, 0, NaN],
                0.25,
            ),
            ...sweep(
                "point range",
                ({ lights }, value) => {
                    lights[2]!.range = value;
                },
                "engine.lights[2].range",
                [0, -1, 1e-3, Infinity],
                20,
            ),
            ...sweep(
                "spot angle",
                ({ lights }, value) => {
                    lights[3]!.angle = value;
                },
                "engine.lights[3].angle",
                [0, 1e-3, Math.PI, 3.1416, NaN],
                1,
            ),
            ...sweep(
                "spot intensity",
                ({ lights }, value) => {
                    lights[3]!.intensity = value;
                },
                "engine.lights[3].intensity",
                [-1, 0, 1e4],
                2,
            ),
            cameraMoved(1),
            ...fogSweep("anisotropy", "anisotropy", [0], 0.5),
            cameraMoved(0),
            step(
                "point light removed",
                ({ scene }) => {
                    scene.lights.splice(2, 1);
                },
                "scene.lights.erase(scene.lights.begin() + 2);",
            ),
            step(
                "point light back",
                ({ scene, lights }) => {
                    scene.lights.splice(2, 0, lights[2]!);
                },
                "{ const std::vector<LightHandle> after(scene.lights.begin() + 2, scene.lights.end()); while (scene.lights.size() > 2) scene.lights.erase(scene.lights.end() - 1); scene.lights.push_back(LightHandle{2}); for (const LightHandle light : after) scene.lights.push_back(light); }",
            ),
            ...sweep(
                "colour uniform",
                ({ color }, value) => {
                    color.value = value;
                },
                "color_value",
                [3, NaN],
                2,
            ),
            ...[true, false].map((refused) =>
                step(
                    `colour refused ${refused}`,
                    ({ color }) => {
                        color.refused = refused;
                    },
                    `color_refused = ${refused};`,
                ),
            ),
            // From 8 on, the callback leaves a uniform unwritten.
            ...sweep(
                "emission uniform",
                ({ emission }, value) => {
                    emission.value = value;
                },
                "emission_value",
                [3, 8],
                2,
            ),
            ...sweep(
                "environment intensity",
                ({ environment }, value) => {
                    environment.intensity = value;
                },
                "fog.environment_ambient_intensity",
                [-1e-9, 0, 2, NaN],
                0.75,
            ),
        ],
    },
    {
        name: "sole sun",
        lights: ["sun"],
        extensions: ["lights"],
        steps: [
            step(
                "sun dropped",
                ({ fog }) => {
                    fog.sun = null;
                },
                "fog.sun.reset();",
            ),
            step(
                "sun back",
                ({ fog, lights }) => {
                    fog.sun = lights[0]!;
                },
                "fog.sun = LightHandle{0};",
            ),
            ...SUN_STEPS,
        ],
    },
    {
        name: "clusters",
        lights: ["sun"],
        extensions: ["clusters"],
        steps: [
            STILL,
            ...sweep(
                "cluster radianceScale",
                ({ scales }, value) => {
                    scales.cluster = value;
                },
                "cluster_scale",
                [-1e-9, 0, 3, NaN],
                1,
            ),
            ...(
                [
                    ["range", [-1, 0, NaN, 1e39]],
                    ["intensity", [-1e-9, 0, 1e30]],
                ] as const
            ).flatMap(([field, values]) =>
                [...values, 4].map((value) =>
                    step(
                        `cluster ${field} ${value}`,
                        ({ cluster }) => {
                            cluster.pointLights[0]![field] = value;
                            cluster._version++;
                        },
                        `clusters().point_lights[0].${field} = ${cppNumber(value)}; ++clusters().version;`,
                    ),
                ),
            ),
            ...[0, 1e-8, 1.1e-8, 1].map((y) =>
                step(
                    `cluster spot direction ${y}`,
                    ({ cluster }) => {
                        cluster.spotLights[0]!["direction"] = [0, y, 0];
                        cluster._version++;
                    },
                    `clusters().spot_lights[0].direction = {0.0, ${cppNumber(y)}, 0.0}; ++clusters().version;`,
                ),
            ),
            cameraMoved(2),
            step(
                "cluster light added",
                ({ cluster }) => {
                    cluster.pointLights.push(cluster.pointLights[0]!);
                },
                "clusters().point_lights.push_back(clusters().point_lights[0]);",
            ),
        ],
    },
    {
        name: "temporal self-shadow along the ray",
        lights: ["sun"],
        density: true,
        options: [
            { temporalReprojection: true, rayDistanceSampling: true },
            "options.temporal_reprojection = options.ray_distance_sampling = true;",
        ],
        extensions: ["selfShadow", "emission"],
        steps: [
            STILL,
            STILL,
            cameraMoved(0.5),
            cameraMoved(0.75),
            ...sweep(
                "self-shadow strength",
                ({ selfShadow }, value) => {
                    selfShadow.strength = value;
                },
                "fog.self_shadow_strength",
                [-1e-9, 0, 1, 1.0000001, NaN],
                0.5,
            ),
            ...[true, false].flatMap((empty) => [
                step(
                    `density empty ${empty}`,
                    ({ density }) => {
                        density.empty = empty;
                    },
                    `density_empty = ${empty};`,
                ),
                STILL,
            ]),
            step(
                "sun dropped",
                ({ fog }) => {
                    fog.sun = null;
                },
                "fog.sun.reset();",
            ),
            step(
                "sun back",
                ({ fog, lights }) => {
                    fog.sun = lights[0]!;
                },
                "fog.sun = LightHandle{0};",
            ),
            ...SUN_STEPS,
            ...fogSweep("maxDensity", "max_density", [1000, 2000], 1),
            ...sweep(
                "far plane",
                ({ camera }, value) => {
                    camera.farPlane = value;
                },
                "engine.cameras[0].far_plane",
                [20],
                CAMERA.farPlane,
            ),
        ],
    },
    {
        name: "orthographic",
        lights: ["sun"],
        orthographic: true,
        options: [
            { temporalReprojection: true },
            "options.temporal_reprojection = true;",
        ],
        extensions: ["farField"],
        steps: [
            STILL,
            ...sweep(
                "half height",
                ({ ortho }, value) => {
                    ortho["halfHeight"] = value;
                },
                "engine.cameras[0].ortho_half_height",
                [0, 1e-3, NaN],
                5,
            ),
            ...sweep(
                "left",
                ({ ortho }, value) => {
                    ortho["left"] = value;
                },
                "engine.cameras[0].ortho_left",
                [5, 4.999, -Infinity],
                -4,
            ),
            ...sweep(
                "top",
                ({ ortho }, value) => {
                    ortho["top"] = value;
                },
                "engine.cameras[0].ortho_top",
                [-5, -4.999, NaN],
                6,
            ),
            cameraMoved(1),
        ],
    },
];

const LIGHT_NATIVE: Record<LightName, string> = {
    sun: "light.kind = LightKind::directional; light.direction = {0.0, -1.0, 0.0}; light.diffuse_color = {1.0, 0.5, 0.25};",
    hemispheric:
        "light.kind = LightKind::hemispheric; light.direction = {0.0, 1.0, 0.0}; light.diffuse_color = {0.5, 0.5, 1.0}; light.ground_color = {0.25, 0.125, 0.0};",
    point: "light.kind = LightKind::point; light.position = {1.0, 2.0, 3.0}; light.diffuse_color = {1.0, 1.0, 1.0}; light.range = 20.0;",
    spot: "light.kind = LightKind::spot; light.position = {3.0, 2.0, 1.0}; light.direction = {0.0, -1.0, 0.5}; light.diffuse_color = {1.0, 1.0, 1.0}; light.angle = 1.0; light.exponent = 2.0; light.range = 20.0;",
};
const HARMONICS = Array.from({ length: 36 }, (_, index) =>
    index % 4 === 3 ? 0 : ((index * 7) % 11) / 16 - 0.25,
);

/** The pinned uniform buffers a frame reads, by label, and the native block each one is. */
const BLOCKS = {
    "fog-params": "params",
    "fog-density-params": "density",
    "fog-selected-lights": "selected_lights",
    "fog-cluster-control": "cluster_control",
    "fog-self-shadow-space": "self_shadow_space",
    "fog-temporal-params": "temporal_params",
    "fog-color-field": "color_field",
    "fog-environment-ambient": "environment_sh",
    "fog-emission-field": "emission_field",
} as const;
type BlockLabel = keyof typeof BLOCKS;

/** A device that keeps what is written to its labelled buffers and lists the passes encoded. */
function fakeGpu() {
    const buffers = new Map<string, Uint8Array>();
    const passes: string[] = [];
    const view = {};
    const resource = (descriptor: { label?: string; size?: number } = {}) => ({
        ...descriptor,
        createView: () => view,
        destroy: () => {},
        getBindGroupLayout: () => view,
        getCompilationInfo: () => Promise.resolve({ messages: [] }),
    });
    const device = {
        limits: {
            maxUniformBufferBindingSize: 65536,
            maxUniformBuffersPerShaderStage: 12,
            maxSampledTexturesPerShaderStage: 16,
            maxSamplersPerShaderStage: 16,
            maxBindingsPerBindGroup: 1000,
            maxBufferSize: 268435456,
            maxComputeWorkgroupsPerDimension: 65535,
        },
        createBuffer: resource,
        createTexture: resource,
        createSampler: resource,
        createShaderModule: resource,
        createBindGroupLayout: resource,
        createPipelineLayout: resource,
        createBindGroup: resource,
        createComputePipeline: resource,
        createRenderPipeline: resource,
        createComputePipelineAsync: (descriptor: object) =>
            Promise.resolve(resource(descriptor)),
        pushErrorScope: () => {},
        popErrorScope: () => Promise.resolve(null),
        queue: {
            writeBuffer(
                buffer: { label: string; size: number },
                offset: number,
                data: Float32Array,
                first = 0,
                count = data.length - first,
            ) {
                let held = buffers.get(buffer.label);
                if (held?.length !== buffer.size)
                    held = new Uint8Array(buffer.size);
                buffers.set(buffer.label, held);
                held.set(
                    new Uint8Array(
                        data.buffer,
                        data.byteOffset + first * 4,
                        count * 4,
                    ),
                    offset,
                );
            },
        },
    };
    const encoder = {
        beginComputePass: ({ label }: { label: string }) => ({
            setPipeline: () => {},
            setBindGroup: () => {},
            dispatchWorkgroups: (x: number, y = 1, z = 1) => {
                passes.push(
                    `${label.replace("volumetric-fog-", "")}(${x},${y},${z})`,
                );
            },
            end: () => {},
        }),
        beginRenderPass: () => ({
            setPipeline: () => {},
            setBindGroup: () => {},
            draw: () => {
                passes.push("composite");
            },
            end: () => {},
        }),
    };
    return { device, encoder, buffers, passes };
}

type Fn<Result = void> = (this: void, ...args: unknown[]) => Result;
const pinned = async <T>(path: string, name: string): Promise<T> =>
    (await importPinnedModule<Record<string, T>>(path))[name]!;

/** The camera of a step, as the native side takes it. */
interface PinStep {
    readonly outcome: string;
    readonly matrices: string;
}

/** Each frame's passes and blocks, or its refusal, of the pin's fog of `variant`. */
async function pinFrames(variant: Variant): Promise<PinStep[]> {
    const fogModule = (name: string) => `volumetric-fog/${name}.js`;
    const enableVolumetricFog = await pinned<Fn<PinFog>>(
        fogModule("volumetric-fog"),
        "enableVolumetricFog",
    );
    const camera = (
        await pinned<Fn<PinCamera>>("camera/free-camera.js", "createFreeCamera")
    )({ x: 0, y: 1, z: -5 }, { x: 0, y: 0.5, z: 5 });
    Object.assign(camera, CAMERA);
    const getProjectionMatrix = await pinned<Fn<Float32Array>>(
        "camera/camera.js",
        "getProjectionMatrix",
    );
    const getViewMatrix = await pinned<Fn<Float32Array>>(
        "camera/camera.js",
        "getViewMatrix",
    );
    const create: Record<LightName, () => Promise<PinLight>> = {
        sun: async () =>
            (
                await pinned<Fn<PinLight>>(
                    "light/directional-light.js",
                    "createDirectionalLight",
                )
            )([0, -1, 0]),
        hemispheric: async () =>
            (
                await pinned<Fn<PinLight>>(
                    "light/hemispheric.js",
                    "createHemisphericLight",
                )
            )([0, 1, 0]),
        point: async () =>
            (
                await pinned<Fn<PinLight>>(
                    "light/point-light.js",
                    "createPointLight",
                )
            )([1, 2, 3]),
        spot: async () =>
            (
                await pinned<Fn<PinLight>>(
                    "light/spot-light.js",
                    "createSpotLight",
                )
            )([3, 2, 1], [0, -1, 0.5], 1, 2),
    };
    const lights: PinLight[] = [];
    for (const name of variant.lights) {
        const light = await create[name]();
        light.intensity = 2;
        if (name === "hemispheric") {
            light.diffuseColor = [0.5, 0.5, 1];
            light.groundColor = [0.25, 0.125, 0];
        } else light.diffuse = name === "sun" ? [1, 0.5, 0.25] : [1, 1, 1];
        if (name === "point" || name === "spot") light.range = 20;
        lights.push(light);
    }
    const { device, encoder, buffers, passes } = fakeGpu();
    const engine = {
        _device: device,
        _currentEncoder: encoder,
        _format: "bgra8unorm",
        useFloatingOrigin: false,
    };
    const surface = {
        engine,
        canvas: { width: 64, height: 64 },
        _renderingContexts: [],
    };
    const target = {
        _width: 64,
        _height: 64,
        _descriptor: { format: "rgba16float", samples: 1 },
        _colorTexture: {},
        _colorView: {},
        _depthTexture: { createView: () => ({}) },
    };
    const cluster: PinCluster = {
        pointLights: [
            {
                position: [1, 1, 1],
                diffuse: [1, 0.5, 0.25],
                range: 4,
                intensity: 4,
            },
        ],
        spotLights: [
            {
                position: [2, 1, 1],
                diffuse: [1, 1, 1],
                range: 4,
                intensity: 2,
                direction: [0, 1, 0],
                angle: 1,
            },
        ],
        _version: 1,
    };
    const scene: PinRig["scene"] = {
        surface,
        _built: false,
        fog: null,
        lights: [...lights],
        meshes: [],
        _renderables: [],
        camera,
        _frameGraph: { _tasks: [] as object[] },
        _disposables: [],
        imageProcessing: {},
        _envTextures: { sphericalHarmonics: Float32Array.from(HARMONICS) },
        _environmentRotation: 0.5,
        _clusteredLightContainer: cluster,
        _clusteredLightGpuState: {
            _device: device,
            _hasSpots: true,
            paramsBuffer: {},
            refresh: () => {},
        },
    };
    const task = {
        name: "scene",
        // The fog finds the task's output linear already.
        _linearSceneColor: true,
        _renderables: [],
        _transparentBindings: [],
        _targetSignature: { _sampleCount: 1 },
        _config: { rt: target },
        _preload: undefined as undefined | (() => Promise<void>),
        scene,
        engine,
        record: () => {},
        dispose: () => {},
    };
    (scene["_frameGraph"] as { _tasks: object[] })._tasks.push(task);
    const rig = {
        camera,
        scene,
        lights,
        cluster,
        ortho: {},
        scales: { light: 1, cluster: 1 },
        density: { value: 2, empty: false, refused: false },
        color: { value: 2, refused: false },
        emission: { value: 2 },
        environment: { intensity: 0 },
        farField: { maxOpacity: 0, skyDistance: 0 },
        selfShadow: { strength: 0 },
    } as unknown as PinRig;
    if (variant.orthographic)
        rig.ortho = (
            await pinned<Fn<PinRig["ortho"]>>(
                "camera/orthographic.js",
                "enableOrthographicCamera",
            )
        )(camera, { halfHeight: 5 });
    const density: PinField = {
        shader: "fn fogDensityAt(p:vec3f)->f32{return 1.0;}",
        uniformFloatCount: 4,
        validate: () => {
            if (rig.density.refused) throw new Error("no density");
        },
        writeUniforms: (data) => {
            data.fill(rig.density.value);
        },
        isEmpty: () => rig.density.empty,
    };
    const fog = enableVolumetricFog(scene, engine, {
        density: 0.1,
        height: 0.5,
        albedo: [0.3, 0.6, 0.3],
        anisotropy: 0.5,
        maxDistance: 40,
        sun: lights[0],
        ...(variant.density ? { densitySource: density } : {}),
        ...variant.options?.[0],
    });
    rig.fog = fog;
    const install: Record<keyof typeof EXTENSIONS, () => Promise<void>> = {
        lights: async () => {
            (
                await pinned<Fn>(
                    fogModule("volumetric-fog-lights"),
                    "enableVolumetricFogLights",
                )
            )(
                fog,
                lights.map((light, index) => ({
                    light,
                    falloff: index % 2 ? "physical" : "standard",
                    get radianceScale() {
                        return rig.scales.light;
                    },
                })),
            );
        },
        clusters: async () => {
            (
                await pinned<Fn>(
                    fogModule("volumetric-fog-clustered"),
                    "enableVolumetricFogClusteredLights",
                )
            )(fog, cluster, {
                get radianceScale() {
                    return rig.scales.cluster;
                },
            });
        },
        color: async () => {
            const field: PinField = {
                shader: "fn fogColorAt(p:vec3f)->vec3f{return p;}",
                uniformFloatCount: 4,
                validate: () => {
                    if (rig.color.refused) throw new Error("no colour");
                },
                writeUniforms: (data) => {
                    data.fill(rig.color.value);
                },
            };
            (
                await pinned<Fn>(
                    fogModule("volumetric-fog-color-field"),
                    "enableVolumetricFogColorField",
                )
            )(fog, field);
        },
        emission: async () => {
            const { emission } = rig;
            (
                await pinned<Fn>(
                    fogModule("volumetric-fog-emission"),
                    "enableVolumetricFogEmissionField",
                )
            )(fog, {
                shader: "fn fogEmissionAt(p:vec3f,d:f32)->vec3f{return p;}",
                uniformFloatCount: 4,
                writeUniforms: (data: Float32Array) => {
                    data.set([emission.value, 0, 0]);
                    if (emission.value < 8) data[3] = 1;
                },
            });
        },
        environment: async () => {
            rig.environment = (
                await pinned<Fn<PinRig["environment"]>>(
                    fogModule("volumetric-fog-environment"),
                    "enableVolumetricFogEnvironmentAmbient",
                )
            )(fog, { intensity: 0.75 });
        },
        farField: async () => {
            rig.farField = (
                await pinned<Fn<PinRig["farField"]>>(
                    fogModule("volumetric-fog-far-field"),
                    "enableVolumetricFogFarField",
                )
            )(fog, { maxOpacity: 0.75 });
        },
        selfShadow: async () => {
            rig.selfShadow = (
                await pinned<Fn<PinRig["selfShadow"]>>(
                    fogModule("volumetric-fog-self-shadow"),
                    "enableVolumetricFogSelfShadowing",
                )
            )(fog, { strength: 0.5 });
        },
    };
    for (const extension of variant.extensions ?? [])
        await install[extension]();
    await task._preload?.();
    task.record();

    const run = (): string => {
        passes.length = 0;
        try {
            if (fog._phase.enabled()) {
                fog._phase.validate();
                fog._phase.execute();
            }
        } catch (error) {
            assert.ok(error instanceof Error);
            return `${error.name}: ${error.message}`;
        }
        return [
            passes.join(" ") || "nothing",
            ...(Object.keys(BLOCKS) as BlockLabel[]).flatMap((label) => {
                const held = buffers.get(label);
                return held
                    ? [`${BLOCKS[label]}=${Buffer.from(held).toString("hex")}`]
                    : [];
            }),
        ].join(" ");
    };
    // A refused grid is a warning of the pin's: it keeps the volume it has.
    const { warn } = console;
    console.warn = () => {};
    try {
        const steps: PinStep[] = [];
        for (const { pin, replaces } of [
            { pin: () => {}, replaces: undefined },
            ...variant.steps,
        ]) {
            pin(rig);
            let outcome = run();
            if (replaces) {
                await new Promise((resolve) => setImmediate(resolve));
                outcome = run();
            }
            steps.push({
                outcome,
                matrices: `camera_world = ${matrix(camera.worldMatrix)}; camera_view = ${matrix(getViewMatrix(camera))}; camera_projection = ${matrix(getProjectionMatrix(camera, 1))};`,
            });
        }
        return steps;
    } finally {
        console.warn = warn;
    }
}

/** The program that runs `variant` over the pin's cameras, one line a frame. */
const nativeProgram = (
    variant: Variant,
    frames: readonly PinStep[],
) => `${fogSource()}
#include <map>
[[maybe_unused]] static double light_scale = 1.0, cluster_scale = 1.0;
[[maybe_unused]] static double density_value = 2.0, color_value = 2.0, emission_value = 2.0;
[[maybe_unused]] static bool density_empty = false, density_refused = false, color_refused = false;
int main() {
    ${frames[0]!.matrices}
    Rig rig;
    auto& [engine, scene] = rig;
    const auto clusters = [&]() -> ClusteredLightContainer& { return engine.clustered_light_containers[0]; };
    ${variant.lights.map((name) => `{ LightRecord light{}; light.intensity = 2.0; ${LIGHT_NATIVE[name]} rig.light(light); }`).join("\n    ")}
    ${variant.orthographic ? "engine.cameras[0].orthographic = true; engine.cameras[0].ortho_half_height = 5.0;" : ""}
    scene.state->environment.has_irradiance = true;
    scene.state->environment.rotation_y = 0.5f;
    scene.state->environment.spherical_harmonics = {{${Array.from({ length: 9 }, (_, index) => `{${HARMONICS.slice(index * 4, index * 4 + 3).join(", ")}}`).join(", ")}}};
    engine.clustered_light_containers.emplace_back();
    clusters().point_lights.push_back({.position = {1.0, 1.0, 1.0}, .diffuse = {1.0, 0.5, 0.25}, .range = 4.0, .intensity = 4.0});
    clusters().spot_lights.push_back({.position = {2.0, 1.0, 1.0}, .diffuse = {1.0, 1.0, 1.0}, .range = 4.0, .intensity = 2.0, .direction = {0.0, 1.0, 0.0}, .angle = 1.0});
    clusters().version = 1.0;
    scene.clustered_lights = ClusteredLightContainerHandle{0};
    VolumetricFogOptions options{};
    options.density = 0.1;
    options.height = 0.5;
    options.albedo = {0.3, 0.6, 0.3};
    options.anisotropy = 0.5;
    options.max_distance = 40.0;
    options.sun = LightHandle{0};
    ${
        variant.density
            ? `options.density_uniform_float_count = 4u;
    options.density_callbacks = {
        .write_uniforms = [](float* data, std::size_t count) { std::fill_n(data, count, static_cast<float>(density_value)); },
        .validate = [] { if (density_refused) throw js::NamedError("Error", "no density"); },
        .is_empty = [] { return density_empty; }};`
            : ""
    }
    ${variant.options?.[1] ?? ""}
    constexpr VolumetricFogHandle handle{0};
    VolumetricFogRecord& fog = rig.fog(options);
    ${(variant.extensions ?? []).map((name) => EXTENSIONS[name]).join("\n    ")}
    static_cast<void>(handle);
    VolumetricFogCpuState cpu{};
    std::map<FogResource, std::vector<float>> uploaded;
    const auto upload = [&](FogResource resource, std::size_t first = 0) {
        const std::span<const float> block = fog_block(cpu, fog, resource);
        std::vector<float>& held = uploaded[resource];
        held.resize(block.size());
        std::ranges::copy(block.subspan(first), held.begin() + static_cast<std::ptrdiff_t>(first));
    };
    const auto run = [&] {
        try {
            // The uploads and passes of the Dawn backend.
            const VolumetricFogFramePrep prep = frame(cpu, fog, engine, scene, {});
            if (!prep.composites) std::printf("nothing");
            if (prep.composites)
                for (const FogUploadedBlock& block : fog_uploaded_blocks(cpu.frame))
                    if (block.dirty) upload(block.resource);
            if (!prep.passes.empty()) {
                upload(FogResource::params);
                if (prep.injects() && fog.temporal_reprojection) upload(FogResource::temporal_params);
                if (cpu.frame.self_shadow.dirty) upload(FogResource::self_shadow_space);
            } else if (prep.params_upload) {
                upload(FogResource::params, *prep.params_upload);
            }
            for (const FogPass& pass : prep.passes) {
                constexpr std::array names{"self-shadow", "inject", "temporal", "integrate"};
                std::printf("%s(%u,%u,%u) ", names[static_cast<std::size_t>(pass.kind)], pass.workgroups[0],
                            pass.workgroups[1], pass.workgroups[2]);
            }
            if (prep.composites) std::printf("composite");
            const auto print = [&](const char* name, FogResource resource) {
                const auto held = uploaded.find(resource);
                if (held == uploaded.end()) return;
                std::printf(" %s=", name);
                for (const std::byte value : std::as_bytes(std::span{held->second}))
                    std::printf("%02x", static_cast<unsigned>(value));
            };
            ${Object.values(BLOCKS)
                .map((name) => `print("${name}", FogResource::${name});`)
                .join("\n            ")}
        } catch (const js::NamedError& error) {
            std::printf("%s: %s", error.name.c_str(), error.what());
        } catch (const std::runtime_error& error) {
            std::printf("Error: %s", error.what());
        }
        std::printf("\\n");
    };
    run();
    ${variant.steps
        .map(
            ({ cpp }, index) =>
                `${frames[index + 1]!.matrices}\n    ${cpp}\n    run();`,
        )
        .join("\n    ")}
}
`;

/** A frame's line by block, so a difference names the first float that differs. */
function blocks(line: string): Record<string, string | number[]> {
    const at = line.search(/ \w+=[0-9a-f]+/);
    if (at < 0) return { frame: line };
    const parts: Record<string, string | number[]> = {
        frame: line.slice(0, at),
    };
    for (const [, name, hex] of line.slice(at).matchAll(/ (\w+)=([0-9a-f]+)/g))
        parts[name!] = Array.from(
            new Float32Array(Uint8Array.from(Buffer.from(hex!, "hex")).buffer),
        );
    return parts;
}

for (const variant of VARIANTS)
    test(
        `a fog refuses, dispatches and uploads what the pin's does: ${variant.name}`,
        { skip: !nativeTools },
        async () => {
            assert.ok(nativeTools);
            const frames = await pinFrames(variant);
            const output = runGeneratedProgram(
                nativeTools,
                `volumetric-fog-${variant.name.replaceAll(" ", "-")}`,
                nativeProgram(variant, frames),
            )
                .trimEnd()
                .split(/\r?\n/);
            const names = ["first", ...variant.steps.map(({ name }) => name)];
            assert.equal(output.length, names.length);
            names.forEach((name, index) => {
                assert.deepEqual(
                    { name, ...blocks(output[index]!) },
                    { name, ...blocks(frames[index]!.outcome) },
                );
            });
        },
    );

test("the steps reach every refusal of a fog's frame", async () => {
    const outcomes = (await Promise.all(VARIANTS.map(pinFrames)))
        .flat()
        .map(({ outcome }) => outcome);
    for (const refusal of [
        "#1152",
        "#1155",
        "#1166",
        "#1136",
        "#1201",
        "#1202",
        "#1203",
        "#1215",
        "near/far planes",
        "camera fov",
        "camera.ortho.halfHeight",
        "ordered orthographic bounds",
        "height must be finite",
        "albedo[0]",
        "ambientRadiance[1]",
        "temporalHistoryWeight",
        "anisotropy",
        "sun.intensity",
        "sun.direction components",
        "sun.direction must not be zero",
        "near plane must remain closer",
        "densitySource uniform[0]",
        "colour field uniform[0]",
        "emission field uniform[3]",
        "maxOpacity",
        "environment ambient intensity",
        "extinction or optical depth",
        "light: radianceScale",
        "light: range",
        "world direction",
        "spotlight angle",
        "ground colour",
        "radianceScale must be finite and nonnegative",
        "Clustered fog lights require",
        "Clustered fog spot direction",
        "strength must be in",
        "no density",
        "no colour",
    ])
        assert.ok(
            outcomes.some((outcome) => outcome.includes(refusal)),
            refusal,
        );
});

const RIGHT_HANDED = ["babylon-lite-rh"];

test(
    "a right-handed program's fog does what the right-handed pin's does",
    { skip: buildsUnderConditions(RIGHT_HANDED) },
    () => {
        const environment = buildConditionsEnvironment(RIGHT_HANDED);
        // Its own runner, not one that reports to this one.
        delete environment.NODE_TEST_CONTEXT;
        const run = spawnSync(
            process.execPath,
            [
                "--test",
                "--test-reporter=tap",
                "--test-name-pattern=sun and density",
                fileURLToPath(import.meta.url),
            ],
            { encoding: "utf8", env: environment, maxBuffer: 1 << 26 },
        );
        assert.equal(run.status, 0, run.stdout + run.stderr);
        assert.match(run.stdout, /^# pass 1$/m);
    },
);
