/**
 * When the native fog injects its volume again and when it drops its
 * history, against the pin's own light set over the same frames.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { createRecordingDevice } from "../src/recording-device.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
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
        fog: fog as unknown as PinScene["fog"],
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

const fogSource = (): string =>
    `#include <bblite/runtime.hpp>
#include <cstdio>
#include <span>
${pinnedWorldTransformHeader(new LoweringContext()).replace("#pragma once", "")}
static double camera_x = 0.0;
namespace bbl::upstream {
using Matrix = std::array<float, 16>;
inline Matrix identity() { return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1}; }
inline Matrix camera_world_matrix(const CameraRecord&) {
    Matrix world = identity();
    world[12] = static_cast<float>(camera_x);
    return world;
}
inline Matrix build_camera_view_matrix(const CameraRecord&) { return identity(); }
inline Matrix build_scene_projection(const CameraRecord&, double) { return identity(); }
inline double effective_aspect_ratio(const CameraRecord&, double width, double height) { return width / height; }
}
${readFileSync("native/src/pal_gpu_volumetric_fog.hpp", "utf8")
    .replace("#pragma once", "")
    .replace(/#include <bblite\/(?:upstream|features)\/.*\n/g, "")}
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
const macros = `#define BBLITE_LIGHT_COOKIES 0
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
