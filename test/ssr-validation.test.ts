/**
 * What the reflections and their composite refuse at creation, as their frame
 * graph records them, and at each frame, against the pin's own refusals.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedTextureHeader } from "../src/lowering/pinned-texture.js";
import { RenderTargetLowerer } from "../src/lowering/render-target-lowerer.js";
import { ssrValidationHeader } from "../src/lowering/ssr-validation-lowerer.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { createRecordingDevice } from "../src/recording-device.js";
import {
    cppFunction,
    cppSection,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

const PHASES = ["create", "record", "execute"] as const;
type Phase = (typeof PHASES)[number];

interface PinInput {
    _descriptor: { samples: number; format: string };
    _width: number;
    _height: number;
    _colorTexture: object | null;
}
interface PinTask {
    enabled: boolean;
    record(): void;
    execute(): number;
}
interface PinRig {
    /** The reflections' configuration at creation, their task afterwards. */
    options: Record<string, unknown>;
    composite: Record<string, unknown>;
    camera: { viewport?: object };
    pyramid: {
        source: object | null;
        width: number;
        texture: { texture: { format: string } };
    };
    inputs: Record<"source" | "normal" | "reflectivity" | "specular", PinInput>;
    settings: { enabled: boolean; scale: number };
}
interface Case {
    name: string;
    pin(rig: PinRig): void;
    /** The same change of the native `rig`. */
    cpp: string;
    phases?: readonly Phase[];
}

const cppNumber = (value: number): string =>
    Number.isNaN(value)
        ? "std::numeric_limits<double>::quiet_NaN()"
        : Number.isFinite(value)
          ? value.toExponential()
          : `${value < 0 ? "-" : ""}std::numeric_limits<double>::infinity()`;

/** Every control at both sides of each of its bounds. */
const CONTROLS: Record<string, [native: string, values: number[]]> = {
    maxDistance: ["max_distance", [0, 1e-46, 1e-3, 1e39, Infinity, NaN]],
    maxSteps: ["max_steps", [0, 1, 1.5, 512, 513]],
    thickness: ["thickness", [-1, 0, 1e-46, 1e-3, NaN]],
    bias: ["bias", [-1e-9, 0, 1e39]],
    edgeFade: ["edge_fade", [-1e-9, 0, 0.5, 0.5000001]],
    maxRoughness: ["max_roughness", [0.2, 1, 1.0000001]],
    roughnessFadeStart: ["roughness_fade_start", [-1e-9, 0, 0.7, 0.7000001]],
    minReflectance: ["min_reflectance", [-1e-9, 0, 1, 1.0000001]],
    roughnessBlur: ["roughness_blur", [-1e-9, 0, 16.000001]],
    environmentIntensity: ["environment_intensity", [-1e-9, 0, 1e39]],
    environmentRotationY: ["environment_rotation_y", [-1e9, -Infinity, NaN]],
};
const LIVE = ["record", "execute"] as const;

const REFLECTION_CASES: Case[] = [
    { name: "nothing", pin: () => {}, cpp: "" },
    ...Object.entries(CONTROLS).flatMap(([field, [native, values]]) =>
        values.map((value) => ({
            name: `${field} ${value}`,
            pin: ({ options }: PinRig) => {
                options[field] = value;
            },
            cpp: `options.${native} = ${cppNumber(value)};`,
        })),
    ),
    ...[
        { x: 0, y: 0, width: 1, height: 1 },
        { x: 0, y: 0, width: 0.5, height: 1 },
        { x: 0, y: 0.25, width: 1, height: 1 },
    ].map((viewport) => ({
        name: `viewport ${JSON.stringify(viewport)}`,
        pin: ({ camera }: PinRig) => {
            camera.viewport = viewport;
        },
        cpp: `rig.engine.cameras[0].viewport = NormalizedViewport{${viewport.x}, ${viewport.y}, ${viewport.width}, ${viewport.height}};`,
    })),
    ...(["source", "normal", "reflectivity"] as const).flatMap((input) => [
        {
            name: `${input} multisampled`,
            pin: ({ inputs }: PinRig) => {
                inputs[input]._descriptor.samples = 4;
            },
            cpp: `rig.record(rig.${input}).samples = 4;`,
        },
        ...(
            [
                ["rgba8unorm", "rgba8_unorm"],
                ["rgba16float", "rgba16_float"],
                ["r8unorm", "r8_unorm"],
            ] as const
        ).map(([format, native]) => ({
            name: `${input} ${format}`,
            pin: ({ inputs }: PinRig) => {
                inputs[input]._descriptor.format = format;
            },
            cpp: `rig.record(rig.${input}).format = TextureFormatClass::${native};`,
        })),
        {
            name: `${input} not built`,
            pin: ({ inputs }: PinRig) => {
                inputs[input]._colorTexture = null;
            },
            cpp: `rig.unbuild(rig.${input});`,
            phases: LIVE,
        },
        {
            name: `${input} of another width`,
            pin: ({ inputs }: PinRig) => {
                inputs[input]._width = 100;
            },
            cpp: `rig.record(rig.${input}).width = 100;`,
            phases: LIVE,
        },
    ]),
    {
        name: "single channel pyramid",
        pin: ({ pyramid }) => {
            pyramid.texture.texture.format = "r32float";
        },
        cpp: "rig.engine.depth_pyramids[0].reduce = DepthPyramidReduce::max;",
    },
    ...[true, false].flatMap((enabled) => [
        {
            name: `pyramid not built, enabled ${enabled}`,
            pin: ({ pyramid, options }: PinRig) => {
                pyramid.source = null;
                options.enabled = enabled;
            },
            cpp: `rig.engine.depth_pyramids[0].built = false; options.enabled = ${enabled};`,
            phases: LIVE,
        },
        {
            name: `pyramid of another size, enabled ${enabled}`,
            pin: ({ pyramid, options }: PinRig) => {
                pyramid.width = 100;
                options.enabled = enabled;
            },
            cpp: `rig.engine.depth_pyramids[0].width = 100; options.enabled = ${enabled};`,
            phases: LIVE,
        },
        {
            name: `maxSteps 0, enabled ${enabled}`,
            pin: ({ options }: PinRig) => {
                options.maxSteps = 0;
                options.enabled = enabled;
            },
            cpp: `options.max_steps = 0; options.enabled = ${enabled};`,
            phases: LIVE,
        },
        {
            name: `reduced by 0.3, enabled ${enabled}`,
            pin: ({ settings }: PinRig) => {
                settings.scale = 0.3;
                settings.enabled = enabled;
            },
            cpp: `options.reduced_scale = 0.3; options.reduced_enabled = ${enabled};`,
            phases: LIVE,
        },
    ]),
    {
        name: "reduced by a quarter",
        pin: ({ settings }) => {
            settings.enabled = true;
            settings.scale = 0.25;
        },
        cpp: "options.reduced_enabled = true; options.reduced_scale = 0.25;",
        phases: LIVE,
    },
];

const COMPOSITE_CASES: Case[] = [
    { name: "nothing", pin: () => {}, cpp: "" },
    {
        name: "multisampled specular",
        pin: ({ inputs }) => {
            inputs.specular._descriptor.samples = 4;
        },
        cpp: "rig.record(rig.specular).samples = 4;",
        phases: ["create"],
    },
    ...(
        [
            ["source", "rgba8unorm", "rgba8_unorm"],
            ["source", "r8unorm", "r8_unorm"],
            ["specular", "rgba8unorm", "rgba8_unorm"],
            ["specular", "r8unorm", "r8_unorm"],
        ] as const
    ).map(([input, format, native]) => ({
        name: `${input} ${format}`,
        pin: ({ inputs }: PinRig) => {
            inputs[input]._descriptor.format = format;
        },
        cpp: `rig.record(rig.${input}).format = TextureFormatClass::${native};`,
        phases: ["create"] as const,
    })),
    ...(["specular", "normal"] as const).flatMap((input) => [
        {
            name: `${input} not built`,
            pin: ({ inputs }: PinRig) => {
                inputs[input]._colorTexture = null;
            },
            cpp: `rig.unbuild(rig.${input});`,
            phases: LIVE,
        },
        {
            name: `${input} of another width`,
            pin: ({ inputs }: PinRig) => {
                inputs[input]._width = 100;
            },
            cpp: `rig.record(rig.${input}).width = 100;`,
            phases: LIVE,
        },
    ]),
    ...[-1e-9, 0, 1, 1e39, NaN].map((strength) => ({
        name: `strength ${strength}`,
        pin: ({ composite }: PinRig) => {
            composite.strength = strength;
        },
        cpp: `composite.strength = ${cppNumber(strength)};`,
    })),
];

const labelled = (cases: readonly Case[]) =>
    PHASES.flatMap((phase) =>
        cases
            .filter(({ phases }) => !phases || phases.includes(phase))
            .map((each) => ({ ...each, phase })),
    );

/** The code \`run\` refuses with, or \`ok\`. */
function outcome(run: () => void): string {
    try {
        run();
    } catch (error) {
        assert.ok(
            error instanceof Error && /^#\d+$/.test(error.message),
            String(error),
        );
        return error.message;
    }
    return "ok";
}

test(
    "the reflections and their composite refuse what the pin does, when it does",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        type Create = (this: void, config: object, engine: object) => PinTask;
        const { createScreenSpaceReflectionTask } = await importPinnedModule<{
            createScreenSpaceReflectionTask: Create;
        }>("post-process/screen-space-reflections.js");
        const { createScreenSpaceReflectionCompositeTask } =
            await importPinnedModule<{
                createScreenSpaceReflectionCompositeTask: Create;
            }>("post-process/screen-space-reflection-composite.js");
        const { enableScreenSpaceReflectionReducedResolution } =
            await importPinnedModule<{
                enableScreenSpaceReflectionReducedResolution(
                    this: void,
                    task: object,
                ): PinRig["settings"];
            }>("post-process/screen-space-reflections-reduced-resolution.js");
        const { createArcRotateCamera } = await importPinnedModule<{
            createArcRotateCamera(
                this: void,
                alpha: number,
                beta: number,
                radius: number,
                target: object,
            ): PinRig["camera"];
        }>("camera/arc-rotate.js");
        const { device, encoder } = createRecordingDevice({
            producer: "screen-space reflection refusal test",
            device: [
                "createBuffer",
                "createTexture",
                "createSampler",
                "createShaderModule",
                "createBindGroupLayout",
                "createPipelineLayout",
                "createRenderPipeline",
                "createBindGroup",
            ],
            queue: ["writeBuffer"],
            encoder: ["beginRenderPass"],
            renderPass: ["setPipeline", "setBindGroup", "draw", "end"],
        });
        const engine = {
            _device: device,
            _currentEncoder: encoder,
            _format: "bgra8unorm",
            canvas: { width: 200, height: 120 },
        };
        const size = { width: 200, height: 120 };

        /** The pin's outcome of \`each\`, on the reflections or their composite. */
        const pinned = (
            each: Case & { phase: Phase },
            composited: boolean,
        ): string => {
            const texture = (format: string) =>
                device.createTexture({ size, format, usage: 0 });
            const input = (format: string): PinInput => ({
                _descriptor: { samples: 1, format },
                _width: size.width,
                _height: size.height,
                _colorTexture: texture(format),
            });
            const inputs = {
                source: input("rgba16float"),
                normal: input("rgba16float"),
                reflectivity: input("rgba8unorm"),
                specular: input("rgba8unorm"),
            };
            const pyramid = texture("rg32float");
            const depth = texture("depth32float");
            const rig: PinRig = {
                camera: createArcRotateCamera(0.4, 1.1, 7, {
                    x: 0,
                    y: 1,
                    z: 0,
                }),
                inputs,
                pyramid: {
                    ...size,
                    texture: {
                        texture: { format: "rg32float" },
                        ...{ view: pyramid.createView() },
                    },
                    source: { texture: depth, view: depth.createView() },
                },
                options: {},
                composite: {},
                settings: { enabled: false, scale: 0.5 },
            };
            rig.options = {
                sourceTexture: inputs.source,
                normalTexture: inputs.normal,
                reflectivityTexture: inputs.reflectivity,
                depthPyramid: rig.pyramid,
                camera: rig.camera,
                maxDistance: 12.5,
                maxSteps: 96,
                thickness: 0.3,
                bias: 0.01,
                edgeFade: 0.1,
                maxRoughness: 0.7,
                roughnessFadeStart: 0.4,
                roughnessBlur: 0,
                minReflectance: 0.04,
            };
            const creating = each.phase === "create";
            if (creating && !composited)
                return outcome(() => {
                    each.pin(rig);
                    createScreenSpaceReflectionTask(rig.options, engine);
                });
            const reflections = createScreenSpaceReflectionTask(
                rig.options,
                engine,
            );
            rig.settings =
                enableScreenSpaceReflectionReducedResolution(reflections);
            rig.settings.enabled = false;
            Object.assign(rig, { options: reflections });
            rig.composite = {
                reflections,
                specularTexture: inputs.specular,
                strength: 0.8,
            };
            const compose = () =>
                createScreenSpaceReflectionCompositeTask(rig.composite, engine);
            if (creating)
                return outcome(() => {
                    each.pin(rig);
                    compose();
                });
            let task = reflections;
            if (composited) {
                reflections.record();
                task = compose();
                Object.assign(rig, { composite: task });
            }
            if (each.phase === "execute") {
                task.record();
                if (composited) reflections.execute();
            }
            each.pin(rig);
            return outcome(() =>
                task[each.phase === "record" ? "record" : "execute"](),
            );
        };
        const reflectionCases = labelled(REFLECTION_CASES);
        const compositeCases = labelled(COMPOSITE_CASES);
        const lines = (
            cases: typeof reflectionCases,
            outcomes: readonly string[],
        ) =>
            cases.map(
                ({ phase, name }, index) =>
                    `${phase} ${name}: ${outcomes[index]}`,
            );
        const expected = [
            ...lines(
                reflectionCases,
                reflectionCases.map((each) => pinned(each, false)),
            ),
            ...lines(
                compositeCases,
                compositeCases.map((each) => pinned(each, true)),
            ),
        ];
        // Every group of refusals is reached.
        for (const code of [
            1476, 1477, 1480, 1482, 1483, 1484, 1485, 1486, 1487, 1488, 1489,
            1490, 1492, 1493,
        ])
            assert.ok(
                expected.some((line) => line.endsWith(`#${code}`)),
                `#${code}`,
            );

        const context = new LoweringContext();
        const shared = readFileSync("native/src/pal_gpu_shared.cpp", "utf8");
        const targets = readFileSync("native/src/pal_gpu_targets.hpp", "utf8");
        const native = (cases: typeof reflectionCases, run: string) =>
            cases
                .map(
                    ({ phase, cpp }) => `    ${run}(Phase::${phase}, [](${
                        run === "reflect"
                            ? "Rig& rig, SsrTaskOptions& options"
                            : "Rig& rig, SsrCompositeTaskOptions& composite"
                    }) {
        static_cast<void>(rig);
        static_cast<void>(${run === "reflect" ? "options" : "composite"});
        ${cpp}
    });`,
                )
                .join("\n");
        const output = runGeneratedProgram(
            nativeTools,
            "ssr-validation",
            `${new RenderTargetLowerer(context).lower().source}
#include <cstdio>
#include <functional>
${pinnedTextureHeader(context).replace("#pragma once", "")}
${ssrValidationHeader(context).replace("#pragma once", "")}
#include "../../native/src/pal_frame_task_targets.hpp"
namespace bbl::pal {
${cppFunction(targets, "inline std::uint32_t render_target_mip_level_count(")}
TextureFormatClass geometry_format_class(const GeometryTextureDescription& description);
std::pair<std::uint32_t, std::uint32_t> surface_target_extent(const Engine&, const RenderTargetRecord& target,
                                                              std::uint32_t width, std::uint32_t height) {
    return {target.width ? target.width : width, target.height ? target.height : height};
}
std::pair<std::uint32_t, std::uint32_t> render_target_extent(const Engine& engine, RenderTargetHandle target) {
    const RenderTargetRecord& record = handle_at(engine.render_targets, target);
    if (record.scale_source.value != invalid_handle && record.width == 0)
        return render_target_extent(engine, record.scale_source);
    return surface_target_extent(engine, record, static_cast<std::uint32_t>(engine.options.width),
                                 static_cast<std::uint32_t>(engine.options.height));
}
${cppFunction(shared, "TextureFormatClass geometry_format_class(")}
void validate_ssr_frame(Engine& engine, const FrameTaskRecord& task);
}
#undef BBLITE_HAS_SSR
#define BBLITE_HAS_SSR 1
${cppSection(shared, "#if BBLITE_HAS_SSR\nnamespace bbl {", "#if BBLITE_PBR_VARIANTS > 0\nnamespace bbl {")}
using namespace bbl;
enum class Phase { create, record, execute };
struct Rig {
    Engine engine;
    Scene scene;
    Phase phase;
    RenderTargetHandle source, normal, reflectivity, specular;
    SsrTaskOptions options;
    explicit Rig(Phase each) : phase(each) {
        engine.options.width = ${size.width};
        engine.options.height = ${size.height};
        scene.engine = &engine;
        engine.cameras.emplace_back();
        DepthPyramidRecord pyramid;
        pyramid.reduce = DepthPyramidReduce::nearest_farthest;
        pyramid.width = ${size.width};
        pyramid.height = ${size.height};
        pyramid.built = true;
        engine.depth_pyramids.push_back(pyramid);
        source = target(TextureFormatClass::rgba16_float);
        normal = target(TextureFormatClass::rgba16_float);
        reflectivity = target(TextureFormatClass::rgba8_unorm);
        specular = target(TextureFormatClass::rgba8_unorm);
        options.source_texture.target = source;
        options.normal_texture.target = normal;
        options.reflectivity_texture.target = reflectivity;
        options.depth_pyramid = DepthPyramidHandle{0};
        options.camera = CameraHandle{0};
        options.max_distance = 12.5;
        options.max_steps = 96;
        options.thickness = 0.3;
        options.bias = 0.01;
        options.edge_fade = 0.1;
        options.max_roughness = 0.7;
        options.roughness_fade_start = 0.4;
        options.roughness_blur = 0;
        options.min_reflectance = 0.04;
    }
    RenderTargetHandle target(TextureFormatClass format) {
        RenderTargetOptions each;
        each.format = format;
        each.has_format = true;
        const RenderTargetHandle made = create_render_target(engine, each);
        FrameTaskRecord producer;
        producer.kind = FrameTaskKind::copy;
        producer.copy.target = made;
        scene.state->tasks.push_back(append_frame_task(engine, std::move(producer)));
        return made;
    }
    RenderTargetRecord& record(RenderTargetHandle handle) { return engine.render_targets[handle.value]; }
    // No task ahead of the reflections writes the target, or a frame finds it released.
    void unbuild(RenderTargetHandle handle) {
        if (phase == Phase::execute) {
            release_render_target_record(engine, handle);
            return;
        }
        std::erase_if(scene.state->tasks, [&](TaskHandle task) {
            const FrameTaskRecord& each = handle_at(engine.frame_tasks, task);
            return each.kind == FrameTaskKind::copy && each.copy.target == handle;
        });
    }
    void check(TaskHandle task) {
        if (phase == Phase::record)
            record_ssr_inputs(engine, scene, task);
        else
            pal::validate_ssr_frame(engine, handle_at(engine.frame_tasks, task));
    }
};
template <class Run> void outcome(Run&& run) {
    try {
        run();
        std::puts("ok");
    } catch (const std::exception& error) {
        std::puts(error.what());
    }
}
void reflect(Phase phase, void (*change)(Rig&, SsrTaskOptions&)) {
    Rig rig{phase};
    if (phase == Phase::create) {
        change(rig, rig.options);
        outcome([&] { static_cast<void>(create_ssr_task(rig.engine, rig.scene, rig.options)); });
        return;
    }
    const TaskHandle task = create_ssr_task(rig.engine, rig.scene, rig.options);
    rig.scene.state->tasks.push_back(task);
    change(rig, handle_at(rig.engine.frame_tasks, task).ssr);
    outcome([&] { rig.check(task); });
}
void compose(Phase phase, void (*change)(Rig&, SsrCompositeTaskOptions&)) {
    Rig rig{phase};
    SsrCompositeTaskOptions options;
    options.reflections_task = create_ssr_task(rig.engine, rig.scene, rig.options);
    rig.scene.state->tasks.push_back(options.reflections_task);
    options.color_texture.target = rig.source;
    options.specular_texture.target = rig.specular;
    options.strength = 0.8;
    if (phase == Phase::create) {
        change(rig, options);
        outcome([&] { static_cast<void>(create_ssr_composite_task(rig.engine, rig.scene, options)); });
        return;
    }
    const TaskHandle task = create_ssr_composite_task(rig.engine, rig.scene, options);
    rig.scene.state->tasks.push_back(task);
    change(rig, handle_at(rig.engine.frame_tasks, task).ssr_composite);
    outcome([&] { rig.check(task); });
}
int main() {
${native(reflectionCases, "reflect")}
${native(compositeCases, "compose")}
    // A geometry renderer's attachments are inputs like a target's, once its task records.
    for (const bool recorded : {true, false})
        outcome([&] {
            Rig rig{Phase::record};
            FrameTaskRecord geometry;
            geometry.kind = FrameTaskKind::geometry;
            geometry.geometry.attachments = {{GeometryTextureType::view_normal},
                                             {GeometryTextureType::reflectivity}};
            const TaskHandle producer = append_frame_task(rig.engine, std::move(geometry));
            if (recorded)
                rig.scene.state->tasks.push_back(producer);
            rig.options.normal_texture = {.source = RenderTextureSource::geometry, .task = producer,
                                          .geometry_type = GeometryTextureType::view_normal};
            rig.options.reflectivity_texture = {.source = RenderTextureSource::geometry, .task = producer,
                                                .geometry_type = GeometryTextureType::reflectivity};
            const TaskHandle task = create_ssr_task(rig.engine, rig.scene, rig.options);
            rig.scene.state->tasks.push_back(task);
            rig.check(task);
        });
}
`,
        )
            .trim()
            .split(/\r?\n/);
        assert.deepEqual(output.splice(-2), ["ok", "#1489"]);
        assert.deepEqual(
            [
                ...lines(reflectionCases, output),
                ...lines(compositeCases, output.slice(reflectionCases.length)),
            ],
            expected,
        );
    },
);
