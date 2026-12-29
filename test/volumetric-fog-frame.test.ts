/**
 * When the native fog injects its volume again and when it drops its
 * history, against the pin's own light set and fog volumes over the same
 * frames, and what it packs of those volumes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sharedPinnedContext } from "../src/lowering/context.js";
import { fogVolumeHeader } from "../src/lowering/fog-volume-lowerer.js";
import { LightLowerer } from "../src/lowering/light-lowerer.js";

import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { createRecordingDevice } from "../src/recording-device.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
    pinnedTransformHeadersFlag,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

interface PinLight {
    lightType: string;
    position: { x: number; y: number; z: number };
    direction: { x: number; y: number; z: number };
    intensity: number;
    shadowGenerator?: object;
}
type Triple = [number, number, number];
interface FogLightModule {
    enableVolumetricFogLights(
        this: void,
        fog: object,
        lights: readonly { light: PinLight }[],
    ): void;
}

/** One frame's edit: over the pin's objects, and the same over the native records. */
interface Step {
    readonly name: string;
    readonly pin?: (scene: PinScene) => void;
    readonly native?: string;
}
interface PinScene {
    readonly fog: Record<string, unknown> & {
        _temporalReset: boolean;
        anisotropy: number;
        density: number;
        shadowsEnabled: boolean;
        albedo: number[];
    };
    readonly lights: readonly PinLight[];
    readonly cookies: { _data: number; _structure: number };
    readonly camera: { worldMatrix: number[] };
    redraw(): void;
}

const REDRAWN: Step = {
    name: "map redrawn",
    pin: (scene) => {
        scene.redraw();
    },
    native: "++revisions[0];",
};
const CAMERA_MOVED: Step = {
    name: "camera moved",
    pin: ({ camera }) => {
        camera.worldMatrix[12]! += 1;
    },
    native: "camera_x += 1.0;",
};
const STEPS: readonly Step[] = [
    { name: "first" },
    { name: "still" },
    {
        name: "light recoloured",
        pin: ({ lights }) => {
            lights[0]!.intensity = 3;
        },
        native: "engine.lights[0].intensity = 3.0;",
    },
    {
        name: "light turned",
        pin: ({ lights }) => {
            lights.at(-1)!.direction.x = 0.5;
        },
        native: "engine.lights.back().direction.x = 0.5f;",
    },
    REDRAWN,
    {
        name: "shadows off",
        pin: ({ fog }) => {
            fog.shadowsEnabled = false;
        },
        native: "fog.shadows_enabled = false;",
    },
    { ...REDRAWN, name: "unread map redrawn" },
    {
        name: "shadows on",
        pin: ({ fog }) => {
            fog.shadowsEnabled = true;
        },
        native: "fog.shadows_enabled = true;",
    },
    {
        name: "denser",
        pin: ({ fog }) => {
            fog.density = 0.25;
        },
        native: "fog.density = 0.25;",
    },
    {
        name: "tinted",
        pin: ({ fog }) => {
            fog.albedo[1] = 0.5;
        },
        native: "fog.albedo.g = 0.5f;",
    },
    {
        name: "cookie moved",
        pin: ({ cookies }) => {
            cookies._data++;
        },
        native: "++inputs.cookie_data;",
    },
    {
        name: "cookie copied",
        pin: ({ cookies }) => {
            cookies._structure++;
        },
        native: "++inputs.cookie_structure;",
    },
    CAMERA_MOVED,
    { name: "still again" },
    {
        name: "isotropic",
        pin: ({ fog }) => {
            fog.anisotropy = 0;
        },
        native: "fog.anisotropy = 0.0;",
    },
    { ...CAMERA_MOVED, name: "camera moved, isotropic" },
];

/** Each step's `changed` and `_temporalReset` of the pin's light set over `kinds`, the last light casting a shadow. */
async function pinFrames(
    kinds: readonly ("point" | "spot" | "directional")[],
): Promise<string[]> {
    const fogLights = await importPinnedModule<FogLightModule>(
        "volumetric-fog/volumetric-fog-lights.js",
    );
    const { createPointLight } = await importPinnedModule<{
        createPointLight(this: void, position: Triple): PinLight;
    }>("light/point-light.js");
    const { createSpotLight } = await importPinnedModule<{
        createSpotLight(
            this: void,
            position: Triple,
            direction: Triple,
            angle: number,
            exponent: number,
        ): PinLight;
    }>("light/spot-light.js");
    const { createDirectionalLight } = await importPinnedModule<{
        createDirectionalLight(this: void, direction: Triple): PinLight;
    }>("light/directional-light.js");
    const { setShadowTaskCasterMeshes } = await importPinnedModule<{
        setShadowTaskCasterMeshes(
            this: void,
            generator: object,
            meshes: readonly object[],
        ): void;
    }>("frame-graph/shadow-inputs.js");
    const lights = kinds.map((kind) =>
        kind === "point"
            ? createPointLight([1, 2, 3])
            : kind === "spot"
              ? createSpotLight([1, 2, 3], [0, -1, 0], 1, 2)
              : createDirectionalLight([0, -1, 0]),
    );
    const generator: {
        _renderShadowMap(engine: object, state: object): number;
        [key: string]: unknown;
    } = {
        _shadowType: "pcf",
        _light: lights.at(-1),
        _config: {},
        _version: 0,
        _renderShadowMap: () => 1,
    };
    lights.at(-1)!.shadowGenerator = generator;
    setShadowTaskCasterMeshes(generator, []);
    const cookies = {
        _data: 0,
        _structure: 0,
        _generation: 0,
        cookies: [],
        _lightIndex: () => 0,
        _fog: () => ({
            layoutEntries: [],
            bindGroupEntries: () => [],
            shader: "",
        }),
    };
    const camera = {
        worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    };
    const fog = {
        sun: undefined,
        shadowsEnabled: true,
        anisotropy: 0.5,
        density: 0.1,
        height: 0,
        heightFalloff: 0,
        albedo: [1, 1, 1],
        ambientRadiance: [0, 0, 0],
        _radianceScale: 1,
        _temporalReset: false,
        _densityUniformFloatCount: 0,
        _task: {
            _config: {},
            scene: {
                lights,
                camera,
                _lightCookies: cookies,
                _frameGraph: { _tasks: [{ name: "shadow" }] },
            },
        },
    };
    fogLights.enableVolumetricFogLights(
        fog,
        lights.map((light) => ({ light })),
    );
    const lighting = (
        fog as unknown as {
            _lighting: {
                prepare(device: object): Promise<object>;
                validate(): void;
                beginFrame(x: number, y: number, z: number): boolean;
            };
        }
    )._lighting;
    const { device } = createRecordingDevice({
        producer: "volumetric fog frame test",
        device: ["createBuffer"],
        queue: ["writeBuffer"],
    });
    const limits = new Proxy({}, { get: () => Number.MAX_SAFE_INTEGER });
    await lighting.prepare(
        new Proxy(device, {
            get: (target, key): unknown =>
                key === "limits" ? limits : Reflect.get(target, key),
        }),
    );
    const scene: PinScene = {
        fog,
        lights,
        cookies,
        camera,
        redraw: () => {
            generator._renderShadowMap({}, {});
        },
    };
    return STEPS.map(({ name, pin }) => {
        pin?.(scene);
        fog._temporalReset = false;
        lighting.validate();
        const [x, y, z] = camera.worldMatrix.slice(12) as Triple;
        const changed = lighting.beginFrame(x, y, z);
        return `${name}: ${changed ? 1 : 0} ${fog._temporalReset ? 1 : 0}`;
    });
}

/** The world of the tests' camera at the origin, looking along +z. */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const headerBody = (header: string): string =>
    header
        .replace("#pragma once", "")
        .replace(/#include <bblite\/(?:upstream|features)\/.*\n/g, "");
/** The pinned and PAL code every fog program holds, as `fogSource` places it. */
const lowerFogHeaders = () => {
    const context = sharedPinnedContext();
    return {
        fog: `${headerBody(new LightLowerer(context).lowerMatrix().source)}
${headerBody(fogVolumeHeader(context))}
${headerBody(readFileSync("native/src/pal_gpu_volumetric_fog.hpp", "utf8"))}`,
    };
};
let fogHeaders: ReturnType<typeof lowerFogHeaders> | undefined;
const fogSource = (projection: Iterable<number> = IDENTITY): string => {
    fogHeaders ??= lowerFogHeaders();
    return `#include <bblite/runtime.hpp>
#include <cstdio>
#include <span>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
static double camera_x = 0.0;
namespace bbl::upstream {
using Matrix = std::array<float, 16>;
inline Matrix identity() { return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1}; }
inline Matrix camera_world_matrix(const CameraRecord&) {
    Matrix world = identity();
    world[12] = static_cast<float>(camera_x);
    return world;
}
inline Matrix build_camera_view_matrix(const CameraRecord&) {
    Matrix view = identity();
    view[12] = -static_cast<float>(camera_x);
    return view;
}
inline Matrix build_scene_projection(const CameraRecord&, double) {
    return {${Array.from(projection, (lane) => `static_cast<float>(${lane})`).join(", ")}};
}
inline double effective_aspect_ratio(const CameraRecord&, double width, double height) { return width / height; }
}
${fogHeaders.fog}
using namespace bbl;
using namespace bbl::pal;
const char* flag(bool value) { return value ? "1" : "0"; }
VolumetricFogFramePrep frame(VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog, const Engine& engine,
                             const Scene& scene, const VolumetricFogFrameInputs& inputs) {
    const CameraRecord camera{};
    const VolumetricFogGrid grid = make_volumetric_fog_grid(fog, camera, 64u, 64u);
    const VolumetricFogFramePrep prep =
        prepare_volumetric_fog_frame(cpu, fog, engine, scene, camera, grid, inputs,
                                     [](std::size_t, const PixelsTexture&) {});
    if (prep.run_volume) {
        cpu.uploaded_params = cpu.params_data;
        cpu.params_initialized = true;
    }
    return prep;
}
`;
};
const macros = `#define BBLITE_LIGHT_COOKIES 0
#define BBLITE_SHADOW_RECEIVERS 0
`;

test(
    "the fog's lights change and restart the history on the frames the pin's do",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        for (const kinds of [["point", "spot"], ["directional"]] as const) {
            const output = runGeneratedProgram(
                nativeTools,
                `volumetric-fog-lights-${kinds.join("-")}`,
                `${macros}${fogSource()}
int main() {
    Engine engine;
    Scene scene; scene.engine = &engine;
    engine.shadow_generators.emplace_back();
    VolumetricFogRecord options{};
    options.enabled = true;
    options.density = 0.1;
    options.anisotropy = 0.5;
    options.max_density = 1.0;
    options.ambient_radiance = {0.0f, 0.0f, 0.0f};
    options.temporal_reprojection = false;
    std::vector<VolumetricFogLightEntry> lights;
${kinds
    .map(
        (kind) => `    {
        LightRecord light{};
        light.kind = LightKind::${kind};
        light.position = {1.0f, 2.0f, 3.0f};
        light.direction = {0.0f, -1.0f, 0.0f};
        light.angle = 1.0;
        light.exponent = 2.0;
        engine.lights.push_back(light);
        lights.push_back({LightHandle{static_cast<std::uint32_t>(engine.lights.size() - 1u)}});
    }`,
    )
    .join("\n")}
    engine.lights.back().shadow_generator = ShadowGeneratorHandle{0};
    engine.volumetric_fogs.push_back(options);
    enable_volumetric_fog_lights(engine, VolumetricFogHandle{0}, lights);
    VolumetricFogRecord& fog = engine.volumetric_fogs[0];
    std::array<std::uint64_t, 1> revisions{};
    VolumetricFogFrameInputs inputs{revisions};
    VolumetricFogCpuState cpu{};
    ${STEPS.map(
        ({ name, native }) => `{
        ${native ?? ""}
        const VolumetricFogFramePrep prep = frame(cpu, fog, engine, scene, inputs);
        std::printf("${name}: %s %s\\n", flag(prep.lighting_changed), flag(prep.reset));
    }`,
    ).join("\n    ")}
}
`,
                { flags: [pinnedTransformHeadersFlag()] },
            );
            assert.deepEqual(
                output.trim().split(/\r?\n/),
                await pinFrames(kinds),
                kinds.join(", "),
            );
        }
    },
);

test(
    "a reused fog volume is injected again when a map, a strength or a cluster it was lit by changes",
    { skip: !nativeTools },
    () => {
        assert.ok(nativeTools);
        const output = runGeneratedProgram(
            nativeTools,
            "volumetric-fog-reuse",
            `${macros}${fogSource()}
int main() {
    Engine engine;
    Scene scene; scene.engine = &engine;
    engine.shadow_generators.emplace_back();
    LightRecord sun{};
    sun.kind = LightKind::directional;
    sun.direction = {0.0f, -1.0f, 0.0f};
    sun.shadow_generator = ShadowGeneratorHandle{0};
    engine.lights.push_back(sun);
    VolumetricFogRecord fog{};
    fog.enabled = true;
    fog.density = 0.1;
    fog.max_density = 1.0;
    fog.temporal_reprojection = false;
    fog.sun = LightHandle{0};
    std::array<std::uint64_t, 1> revisions{1u};
    const VolumetricFogFrameInputs inputs{revisions};
    const auto run = [&](const char* name, VolumetricFogCpuState& cpu) {
        const VolumetricFogFramePrep prep = frame(cpu, fog, engine, scene, inputs);
        std::printf("%s: %s %s\\n", name, flag(prep.run_volume), flag(prep.reset));
    };
    VolumetricFogCpuState cpu{};
    run("first", cpu);
    run("still", cpu);
    ++revisions[0];
    run("sun map redrawn", cpu);
    run("still", cpu);
    fog.self_shadow_enabled = true;
    run("self shadow", cpu);
    run("still", cpu);
    fog.self_shadow_strength = 0.5;
    run("self shadow strength", cpu);
    run("still", cpu);

    engine.clustered_light_containers.emplace_back();
    ClusteredLightContainer& clusters = engine.clustered_light_containers.back();
    ClusteredLight lamp{};
    lamp.range = 4.0;
    lamp.intensity = 1.0;
    clusters.point_lights.push_back(lamp);
    clusters.version = 1.0;
    scene.clustered_lights = ClusteredLightContainerHandle{0};
    fog.self_shadow_enabled = false;
    fog.clustered_lights_enabled = true;
    VolumetricFogCpuState lit{};
    run("clusters", lit);
    run("still", lit);
    clusters.version = 2.0;
    run("marked dirty, unchanged", lit);
    clusters.point_lights[0].intensity = 2.0;
    clusters.version = 3.0;
    run("cluster lamp brighter", lit);
    run("still", lit);
    fog.clustered_radiance_scale = 2.0;
    run("cluster scale", lit);

    fog.clustered_lights_enabled = false;
    fog.shadow_controls_enabled = true;
    VolumetricFogCpuState styled{};
    run("styled", styled);
    run("still", styled);
    ++revisions[0];
    run("styled map redrawn", styled);
}
`,
            { flags: [pinnedTransformHeadersFlag()] },
        );
        assert.deepEqual(output.trim().split(/\r?\n/), [
            "first: 1 1",
            "still: 0 0",
            "sun map redrawn: 1 0",
            "still: 0 0",
            "self shadow: 1 0",
            "still: 0 0",
            "self shadow strength: 1 0",
            "still: 0 0",
            "clusters: 1 1",
            "still: 0 0",
            "marked dirty, unchanged: 0 0",
            "cluster lamp brighter: 1 1",
            "still: 0 0",
            "cluster scale: 1 1",
            "styled: 1 1",
            "still: 0 0",
            // Phase-free history blends the refreshed map.
            "styled map redrawn: 1 0",
        ]);
    },
);

interface PinVolume {
    shape: string;
    space: string;
    enabled: boolean;
    density: number;
    maxDensity: number;
    height: number;
    blendMode: string;
    albedo: readonly number[];
    distanceFade: readonly number[] | null;
    densityMask: { tiling: readonly number[]; offset: readonly number[] };
    position: { x: number };
}
interface PinVolumeScene {
    readonly fog: {
        maxDensity: number;
        density: number;
        anisotropy: number;
        _temporalReset: boolean;
        _task: { scene: { camera: PinVolumeCamera } };
    };
    /** The box, the ellipsoid with a density source, the global volume. */
    readonly volumes: readonly [PinVolume, PinVolume, PinVolume];
    readonly uniforms: number[];
}
interface PinVolumeCamera {
    worldMatrix: Float32Array;
    worldMatrixVersion: number;
    [key: string]: unknown;
}
interface VolumeStep {
    readonly name: string;
    readonly pin?: (scene: PinVolumeScene) => void;
    readonly native?: string;
}
const VOLUME_CAMERA_MOVED: VolumeStep = {
    name: "camera moved",
    pin: ({ fog }) => {
        const { camera } = fog._task.scene;
        camera.worldMatrix[12]! += 0.25;
        camera.worldMatrixVersion++;
    },
    native: "camera_x += 0.25;",
};
const VOLUME_STEPS: readonly VolumeStep[] = [
    { name: "first" },
    { name: "still" },
    {
        name: "box moved",
        pin: ({ volumes }) => {
            volumes[0].position.x = 0.5;
        },
        native: "box.position.x = 0.5; ++box.world_matrix_version;",
    },
    {
        name: "box denser",
        pin: ({ volumes }) => {
            volumes[0].density = 0.375;
        },
        native: "box.density = 0.375;",
    },
    {
        name: "box outside the view",
        pin: ({ volumes }) => {
            volumes[0].position.x = 400;
        },
        native: "box.position.x = 400.0; ++box.world_matrix_version;",
    },
    {
        name: "box back",
        pin: ({ volumes }) => {
            volumes[0].position.x = 0;
        },
        native: "box.position.x = 0.0; ++box.world_matrix_version;",
    },
    {
        name: "uniform scrolled",
        pin: ({ uniforms }) => {
            uniforms[0] = 2;
        },
        native: "uniforms[0] = 2.0f;",
    },
    {
        name: "one tint",
        pin: ({ volumes }) => {
            volumes[1].albedo = [1, 1, 1];
        },
        native: "ellipsoid.albedo = {1.0f, 1.0f, 1.0f};",
    },
    {
        name: "uniform scrolled over one tint",
        pin: ({ uniforms }) => {
            uniforms[0] = 3;
        },
        native: "uniforms[0] = 3.0f;",
    },
    VOLUME_CAMERA_MOVED,
    {
        name: "box follows the camera",
        pin: ({ volumes }) => {
            volumes[0].space = "camera";
        },
        native: 'box.space = "camera";',
    },
    { ...VOLUME_CAMERA_MOVED, name: "camera and box moved" },
    {
        name: "box back in the world",
        pin: ({ volumes }) => {
            volumes[0].space = "world";
        },
        native: 'box.space = "world";',
    },
    {
        name: "anisotropic",
        pin: ({ fog }) => {
            fog.anisotropy = 0.5;
        },
        native: "fog.anisotropy = 0.5;",
    },
    { ...VOLUME_CAMERA_MOVED, name: "camera moved, anisotropic" },
    {
        name: "faded, multiplied",
        pin: ({ volumes }) => {
            volumes[2].distanceFade = [4, 8];
            volumes[2].blendMode = "multiply";
        },
        native: `global.has_distance_fade = true; global.distance_fade = {4.0, 8.0};
        global.blend_mode = "multiply";`,
    },
    {
        name: "other camera",
        pin: ({ fog }) => {
            fog._task.scene.camera = { ...fog._task.scene.camera };
        },
        native: "camera = &other;",
    },
    {
        name: "only the global volume",
        pin: ({ volumes }) => {
            volumes[0].enabled = false;
            volumes[1].density = 0;
        },
        native: "box.enabled = false; ellipsoid.density = 0.0;",
    },
    {
        name: "none",
        pin: ({ volumes }) => {
            volumes[2].enabled = false;
        },
        native: "global.enabled = false;",
    },
    {
        name: "over the ceiling",
        pin: ({ volumes, fog }) => {
            volumes[2].enabled = true;
            fog.maxDensity = 0.125;
        },
        native: "global.enabled = true; fog.max_density = 0.125;",
    },
    {
        name: "negative density",
        pin: ({ volumes, fog }) => {
            fog.maxDensity = 4;
            volumes[2].density = -1;
        },
        native: "fog.max_density = 4.0; global.density = -1.0;",
    },
];
const VOLUME_CAMERA = { nearPlane: 1, farPlane: 50, fov: 1 };

/** The pin's projection of the camera, and each step's restart, emptiness and packed block, or its refusal. */
async function pinVolumeFrames(): Promise<{
    projection: Float32Array;
    steps: string[];
}> {
    const { createFogVolume } = await importPinnedModule<{
        createFogVolume(this: void, options: object): PinVolume;
    }>("volumetric-fog/fog-volume.js");
    const { enableVolumetricFogVolumes } = await importPinnedModule<{
        enableVolumetricFogVolumes(
            this: void,
            fog: object,
            volumes: readonly PinVolume[],
        ): void;
    }>("volumetric-fog/volumetric-fog-volumes.js");
    const uniforms = [1, 0, 0, 0];
    const volumes: [PinVolume, PinVolume, PinVolume] = [
        createFogVolume({
            size: [2, 2, 2],
            density: 0.25,
            maxDensity: 0.5,
            edgeFade: 0.25,
        }),
        createFogVolume({
            shape: "ellipsoid",
            size: [4, 2, 4],
            density: 0.5,
            albedo: [1, 0.5, 0.25],
            densitySource: {
                shader: "fn cloud() {}",
                functionName: "cloud",
                uniformFloatCount: 4,
                writeUniforms: (data: Float32Array) => {
                    data.set(uniforms);
                },
            },
        }),
        createFogVolume({
            shape: "global",
            density: 0.125,
            height: 2,
            heightFalloff: 0.5,
        }),
    ];
    volumes.forEach((volume, index) => {
        Object.assign(volume.position, { z: 6 + index * 2 });
    });
    const camera: PinVolumeCamera = {
        worldMatrix: Float32Array.from(IDENTITY),
        worldMatrixVersion: 1,
        _viewCache: new Float32Array(16),
        _projCache: new Float32Array(16),
        _vpCache: new Float32Array(16),
        ...VOLUME_CAMERA,
    };
    const { getProjectionMatrix } = await importPinnedModule<{
        getProjectionMatrix(
            this: void,
            camera: object,
            aspect: number,
        ): Float32Array;
    }>("camera/camera.js");
    const { device } = createRecordingDevice({
        producer: "fog volume frame test",
        device: ["createBuffer", "createSampler"],
        queue: ["writeBuffer"],
    });
    const fog = {
        density: 0,
        albedo: [1, 1, 1],
        maxDensity: 4,
        maxDistance: 100,
        tileSize: 8,
        depthSlices: 16,
        depthMapping: { kind: "power", exponent: 2 },
        rayDistanceSampling: false,
        anisotropy: 0,
        ambientRadiance: [0, 0, 0],
        shadowsEnabled: true,
        height: 0,
        heightFalloff: 0,
        _temporalReset: false,
        _gpu: null,
        _densitySource: null as {
            isEmpty(): boolean;
            writeUniforms(data: Float32Array): void;
        } | null,
        _task: {
            _config: { rt: { _width: 64, _height: 64 } },
            engine: {
                _device: new Proxy(device, {
                    get: (target, key): unknown =>
                        key === "limits"
                            ? { maxUniformBufferBindingSize: 65536 }
                            : Reflect.get(target, key),
                }),
            },
            scene: { camera, lights: [] },
        },
    };
    enableVolumetricFogVolumes(fog, volumes);
    const source = fog._densitySource;
    assert.ok(source);
    const scene: PinVolumeScene = { fog, volumes, uniforms };
    const steps = VOLUME_STEPS.map(({ name, pin }) => {
        pin?.(scene);
        fog._temporalReset = false;
        try {
            const empty = source.isEmpty();
            const packed = new Float32Array((1 + 3 * 12 + 1) * 4);
            source.writeUniforms(packed);
            return `${name}: ${fog._temporalReset ? 1 : 0} ${empty ? 1 : 0} ${Buffer.from(packed.buffer).toString("hex")}`;
        } catch (error) {
            assert.ok(error instanceof Error);
            return `${name}: ${error.name}: ${error.message}`;
        }
    });
    return { projection: getProjectionMatrix(camera, 1).slice(), steps };
}

test(
    "fog volumes pack the block and restart the history as the pin's do",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const pinned = await pinVolumeFrames();
        const output = runGeneratedProgram(
            nativeTools,
            "volumetric-fog-volumes",
            `${macros}${fogSource(pinned.projection)}
int main() {
    Engine engine;
    static std::array<float, 4> uniforms{1.0f, 0.0f, 0.0f, 0.0f};
    FogVolumeOptions options{};
    options.size = {2.0f, 2.0f, 2.0f};
    options.density = 0.25;
    options.max_density = 0.5;
    options.edge_fade = 0.25;
    std::vector<FogVolumeHandle> handles{create_fog_volume(engine, options)};
    options = {};
    options.shape = "ellipsoid";
    options.size = {4.0f, 2.0f, 4.0f};
    options.density = options.max_density = 0.5;
    options.albedo = {1.0f, 0.5f, 0.25f};
    options.density_source_name = "cloud";
    options.density_uniform_float_count = 4;
    options.density_write_uniforms = [](float* data, std::size_t count) {
        std::copy_n(uniforms.begin(), count, data);
    };
    handles.push_back(create_fog_volume(engine, options));
    options = {};
    options.shape = "global";
    options.density = options.max_density = 0.125;
    options.height = 2.0;
    options.height_falloff = 0.5;
    handles.push_back(create_fog_volume(engine, options));
    FogVolumeRecord& box = engine.fog_volumes[0];
    FogVolumeRecord& ellipsoid = engine.fog_volumes[1];
    FogVolumeRecord& global = engine.fog_volumes[2];
    box.position.z = 6.0;
    ellipsoid.position.z = 8.0;
    global.position.z = 10.0;
    engine.volumetric_fogs.emplace_back();
    VolumetricFogRecord& fog = engine.volumetric_fogs[0];
    fog.enabled = true;
    fog.density = 0.0;
    fog.albedo = {1.0f, 1.0f, 1.0f};
    fog.max_density = 4.0;
    fog.max_distance = 100.0;
    fog.tile_size = 8.0;
    fog.depth_slices = 16.0;
    fog.depth_mapping_kind = VolumetricFogDepthMappingKind::power;
    fog.depth_mapping_exponent = 2.0;
    fog.anisotropy = 0.0;
    enable_volumetric_fog_volumes(engine, VolumetricFogHandle{0}, handles);
    CameraRecord first{};
    first.near_plane = ${VOLUME_CAMERA.nearPlane}.0;
    first.far_plane = ${VOLUME_CAMERA.farPlane}.0;
    CameraRecord other = first;
    const CameraRecord* camera = &first;
    VolumetricFogCpuState cpu{};
    const auto run = [&](const char* name) {
        cpu.temporal_reset = false;
        try {
            const VolumetricFogGrid grid = make_volumetric_fog_grid(fog, *camera, 64u, 64u);
            const FogTransferMode mode = advance_fog_volumes(cpu, fog, engine, *camera, grid);
            std::printf("%s: %s %s ", name, flag(cpu.temporal_reset), flag(mode != FogTransferMode::medium));
            for (const std::byte value : std::as_bytes(std::span{cpu.volumes_data}))
                std::printf("%02x", static_cast<unsigned>(value));
            std::printf("\\n");
        } catch (const js::NamedError& error) {
            std::printf("%s: %s: %s\\n", name, error.name.c_str(), error.what());
        }
    };
    // The pin packs the volumes a first time where they are selected.
    static_cast<void>(advance_fog_volumes(cpu, fog, engine, first, make_volumetric_fog_grid(fog, first, 64u, 64u)));
    ${VOLUME_STEPS.map(
        ({ name, native }) => `${native ?? ""}
    run("${name}");`,
    ).join("\n    ")}
}
`,
            { flags: [pinnedTransformHeadersFlag()] },
        );
        assert.deepEqual(output.trim().split(/\r?\n/), pinned.steps);
        // The steps cover both answers of the restart and of the emptiness.
        for (const outcome of [/: 0 0 /, /: 1 0 /, /: 1 1 /, /RangeError/])
            assert.ok(pinned.steps.some((line) => outcome.test(line)));
    },
);

/** What a fog and its sun hold, on either side of the pin's limits. */
interface Radiance {
    readonly name: string;
    readonly maxDensity: number;
    readonly intensity: number;
    readonly phaseFree?: true;
    readonly radial?: true;
}
const RADIANCES: readonly Radiance[] = [
    { name: "dim", maxDensity: 0.5, intensity: 2 },
    { name: "bright", maxDensity: 0.5, intensity: 1e7 },
    { name: "phase free", maxDensity: 0.5, intensity: 1e7, phaseFree: true },
    { name: "along the ray", maxDensity: 0.5, intensity: 1e5, radial: true },
    { name: "dense", maxDensity: 65505, intensity: 1 },
    { name: "deep", maxDensity: 1000, intensity: 1 },
    {
        name: "deep along the ray",
        maxDensity: 1000,
        intensity: 1,
        radial: true,
    },
    { name: "blinding", maxDensity: 0.5, intensity: 1e300 },
];

test(
    "a fog's radiance takes the pin's storage units and limits, and its sun the pin's direction",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const { volumetricFogRadianceScale } = await importPinnedModule<{
            volumetricFogRadianceScale(
                this: void,
                maxDensity: number,
                range: number,
                albedo: Triple,
                ambient: Triple,
                sunColor: Triple,
                sunIntensity: number,
                anisotropy: number,
                phaseFree: boolean,
                radial: boolean,
            ): number;
        }>("volumetric-fog/volumetric-fog-radiance.js");
        const { writeWorldLightDirection } = await importPinnedModule<{
            writeWorldLightDirection(
                this: void,
                data: Float32Array,
                offset: number,
                world: readonly number[],
                direction: { x: number; y: number; z: number },
            ): void;
        }>("light/light-base.js");
        const directions: readonly Triple[] = [
            [0, -2, 0],
            [3, -4, 12],
        ];
        const output = runGeneratedProgram(
            nativeTools,
            "volumetric-fog-radiance",
            `${macros}${fogSource()}
int main() {
    Engine engine;
    Scene scene; scene.engine = &engine;
    LightRecord sun{};
    sun.kind = LightKind::directional;
    sun.diffuse_color = {1.0f, 0.5f, 0.25f};
    engine.lights.push_back(sun);
    const auto options = [] {
        VolumetricFogRecord fog{};
        fog.enabled = true;
        fog.density = 0.1;
        fog.albedo = {1.0f, 0.5f, 0.75f};
        fog.ambient_radiance = {0.25f, 0.5f, 0.125f};
        fog.anisotropy = 0.5;
        fog.temporal_reprojection = false;
        fog.sun = LightHandle{0};
        return fog;
    };
    const auto radiance = [&](const char* name, double max_density, double intensity, bool phase_free, bool radial) {
        VolumetricFogRecord fog = options();
        fog.max_density = max_density;
        fog.temporal_reprojection = phase_free;
        fog.ray_distance_sampling = radial;
        engine.lights[0].intensity = intensity;
        VolumetricFogGrid grid{};
        grid.near_depth = 1.0;
        grid.far_depth = 101.0;
        try {
            std::printf("%s: %.17g\\n", name, compute_volumetric_fog_radiance_scale(fog, engine, scene, grid));
        } catch (const js::NamedError& error) {
            std::printf("%s: %s: %s\\n", name, error.name.c_str(), error.what());
        }
    };
    ${RADIANCES.map(
        ({ name, maxDensity, intensity, phaseFree, radial }) =>
            `radiance("${name}", ${maxDensity.toExponential()}, ${intensity.toExponential()}, ${phaseFree ?? false}, ${radial ?? false});`,
    ).join("\n    ")}
    const auto direction = [&](Vec3 value) {
        engine.lights[0].intensity = 1.0;
        engine.lights[0].direction = value;
        VolumetricFogRecord fog = options();
        fog.max_density = 0.5;
        VolumetricFogCpuState cpu{};
        static_cast<void>(frame(cpu, fog, engine, scene, {}));
        std::printf("%.9g %.9g %.9g\\n", cpu.params_data[36], cpu.params_data[37], cpu.params_data[38]);
    };
    ${directions
        .map(
            (lanes) =>
                `direction({${lanes.map((lane) => `${lane}.0f`).join(", ")}});`,
        )
        .join("\n    ")}
}
`,
            { flags: [pinnedTransformHeadersFlag()] },
        );
        const lines = output.trim().split(/\r?\n/);
        assert.deepEqual(
            lines.slice(0, RADIANCES.length).map((line) => {
                const [name, ...rest] = line.split(": ");
                const value = Number(rest[0]);
                return [name, Number.isNaN(value) ? rest.join(": ") : value];
            }),
            RADIANCES.map((row) => {
                try {
                    return [
                        row.name,
                        volumetricFogRadianceScale(
                            row.maxDensity,
                            100,
                            [1, 0.5, 0.75],
                            [0.25, 0.5, 0.125],
                            [1, 0.5, 0.25],
                            row.intensity,
                            0.5,
                            row.phaseFree ?? false,
                            row.radial ?? false,
                        ),
                    ];
                } catch (error) {
                    assert.ok(error instanceof RangeError);
                    return [row.name, `${error.name}: ${error.message}`];
                }
            }),
        );
        assert.deepEqual(
            lines
                .slice(RADIANCES.length)
                .map((line) => Float32Array.from(line.split(" "), Number)),
            directions.map(([x, y, z]) => {
                const data = new Float32Array(3);
                writeWorldLightDirection(data, 0, IDENTITY, { x, y, z });
                return data;
            }),
        );
    },
);

test(
    "a disposed fog's resources and its dust's are released, and the dust buffer grows to the device's limits",
    { skip: !nativeTools },
    () => {
        assert.ok(nativeTools);
        const output = runGeneratedProgram(
            nativeTools,
            "volumetric-fog-release",
            `${macros}${fogSource()}
struct FogResources {
    std::uint32_t program_id = invalid_handle;
    std::shared_ptr<int> texture{};
};
int main() {
    Engine engine;
    engine.volumetric_fogs.resize(2);
    const auto held = std::make_shared<int>(0);
    std::vector<FogResources> instances{{0u, held}, {1u, held}};
    std::unordered_map<std::uint32_t, FogResources> dust;
    for (std::uint32_t index = 0; index < 4u; ++index) {
        FrameTaskRecord task{};
        task.kind = FrameTaskKind::volumetric_fog_dust;
        task.volumetric_fog_dust.fog = VolumetricFogHandle{index % 2u};
        engine.frame_tasks.push_back(task);
        dust[index] = {0u, held};
    }
    const auto report = [&](const char* name) {
        release_disposed_volumetric_fogs(instances, dust, engine);
        std::printf("%s: %ld\\n", name, held.use_count() - 1);
    };
    report("live");
    engine.frame_tasks[0].slot_retired = true;
    report("dust task retired");
    dispose_volumetric_fog(engine, VolumetricFogHandle{1});
    report("fog disposed");
    dispose_volumetric_fog(engine, VolumetricFogHandle{0});
    report("both disposed");
    const auto capacity = [&](std::uint32_t count) {
        std::printf("%u: %u\\n", count, fog_dust_capacity(count, engine));
    };
    capacity(1u);
    capacity(65537u);
    capacity(16777216u);
    engine.options.required_limits = {{"maxStorageBufferBindingSize", 268435456.0}};
    capacity(16777216u);
    FogVolumeOptions flat{};
    flat.density_mask_texture = StoredTexture{PixelsTexture{}};
    try {
        static_cast<void>(create_fog_volume(engine, flat));
    } catch (const js::NamedError& error) {
        std::printf("%s: %s\\n", error.name.c_str(), error.what());
    }
}
`,
            { flags: [pinnedTransformHeadersFlag()] },
        );
        assert.deepEqual(output.trim().split(/\r?\n/), [
            "live: 6",
            "dust task retired: 5",
            // The fog itself and the two dust tasks that read it.
            "fog disposed: 2",
            "both disposed: 0",
            "1: 65536",
            "65537: 131072",
            // The default 128 MiB binding, then the device's raised one.
            "16777216: 8388608",
            "16777216: 16777216",
            "TypeError: Fog volume density masks require a 3D texture and three-component tiling and offset.",
        ]);
    },
);
