import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { floatLiteral } from "../src/cpp-literals.js";
import { bakeNodeParticleSystems } from "../src/cli-generate.js";
import { compileIrSource } from "../src/ir/compile.js";
import { AnimationLowerer } from "../src/lowering/animation-lowerer.js";
import { BillboardLowerer } from "../src/lowering/billboard-lowerer.js";
import { lowerSceneBeforeRenderDispatch } from "../src/lowering/camera-control-attachment.js";
import { lowerArcRotateUnit } from "./arc-rotate-unit.js";
import { CameraLowerer } from "../src/lowering/camera-lowerer.js";
import { lowerComputeDispatch } from "../src/lowering/compute-dispatch-lowerer.js";
import { lowerComputeFrameGraph } from "../src/lowering/compute-frame-graph-lowerer.js";
import { lowerComputeTaskExecution } from "../src/lowering/compute-task-execution-lowerer.js";
import { lowerComputeTask } from "../src/lowering/compute-task-lowerer.js";
import { computeTextureSamplingHeader } from "../src/lowering/compute-texture-descriptor.js";
import { lowerComputeTextureMipmaps } from "../src/lowering/compute-texture-mipmaps-lowerer.js";
import { lowerComputeUniformWriter } from "../src/lowering/compute-uniform-writer-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerDeviceRecovery } from "../src/lowering/device-recovery-lowerer.js";
import { lowerEngineDisposal } from "../src/lowering/engine-dispose-lowerer.js";
import { EngineLowerer } from "../src/lowering/engine-lowerer.js";
import { lowerGpuTaskTiming } from "../src/lowering/gpu-task-timing-lowerer.js";
import {
    NodeParticleLowerer,
    type NodeParticleSystemEmit,
} from "../src/lowering/node-particle-lowerer.js";
import type { LiveGraph } from "../src/lowering/node-particle-live-lowerer.js";
import { pinnedLookDirectionHeader } from "../src/lowering/pinned-look-direction.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { pinnedVec3Header } from "../src/lowering/pinned-vec3.js";
import { pinnedSurfaceHeader } from "../src/lowering/pinned-surface.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { sceneNodeTransformsSource } from "../src/lowering/scene-node-transforms.js";
import { SplatLowerer } from "../src/lowering/splat-lowerer.js";
import { SpriteLowerer } from "../src/lowering/sprite-lowerer.js";
import { lowerStorageBuffer } from "../src/lowering/storage-buffer-lowerer.js";
import { lowerStorageReadback } from "../src/lowering/storage-readback-lowerer.js";
import {
    bakeNodeParticles,
    type NodeParticleColumn,
} from "../src/pinned-node-particle.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";
import { pinnedError, pinnedErrorsCpp } from "./pinned-errors.js";
import { createPinnedScene, type PinnedScene } from "./pinned-scene.js";

const tools = optionalNativeFixtureTools();

/** The PAL's worker build with offscreen surfaces, as the compute and timing bodies need it. */
const OFFSCREEN_FLAGS = ["/DBBLITE_WORKERS=1", "/DBBLITE_OFFSCREEN_SURFACES=1"];

test(
    "property-only scene registration seeks late managers and freezes their groups",
    { skip: !tools },
    () => {
        runNativeFixture(tools!, "animation-manager-seek-check", {
            upstream: {
                features: ["core", "renderer:scene", "animation:property"],
                sources: [
                    "scene_core.cpp",
                    "animation_property.cpp",
                    "camera_controls.cpp",
                    "camera_math.cpp",
                ],
            },
        });
    },
);

test(
    "native manager follows clock, callback order, cancellation and restart contracts",
    { skip: !tools },
    () => {
        const { header, source } = new AnimationLowerer(
            new LoweringContext(),
        ).lowerPropertyAnimation();
        assert.match(
            runNativeFixture(tools!, "animation-manager-clock-check", {
                files: {
                    "bblite/upstream/property_animation.hpp": header,
                    "property_animation.cpp": source,
                },
            }),
            /animation-manager-clock-check: ok/,
        );
    },
);

/** Lower the production camera units and their headers for a native fixture. */
function cameraFiles(arcRotate: boolean): Record<string, string> {
    const context = new LoweringContext();
    const lowerer = new CameraLowerer(context);
    const controls = lowerer.lowerControls();
    const files: Record<string, string> = {
        "bblite/upstream/camera_controls.hpp": controls.header,
        "controls.cpp": controls.source,
    };
    if (arcRotate) {
        const camera = lowerArcRotateUnit(lowerer);
        files["bblite/upstream/camera_math.hpp"] = camera.header;
        files["bblite/upstream/pinned_matrix.hpp"] =
            pinnedMatrixHeader(context);
        files["bblite/upstream/pinned_world_transform.hpp"] =
            pinnedWorldTransformHeader(context);
        files["arc.cpp"] = camera.source;
    }
    return files;
}

test(
    "camera controls preserve per-scene deltas and canvas attachment order",
    { skip: !tools },
    async () => {
        const { createArcRotateCamera } = await importPinnedModule<{
            createArcRotateCamera(
                this: void,
                alpha: number,
                beta: number,
                radius: number,
                target: object,
            ): object;
        }>("camera/arc-rotate.js");
        const { attachControl } = await importPinnedModule<{
            attachControl(
                this: void,
                camera: object,
                canvas: object,
                scene: PinnedScene,
                options: object,
            ): () => void;
        }>("camera/arc-rotate-controls.js");
        const first = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        const second = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        const pointerDown: Array<(event: object) => void> = [];
        const canvas = {
            addEventListener(name: string, handler: (event: object) => void) {
                if (name === "pointerdown") pointerDown.push(handler);
            },
        };
        const pinnedOrder: number[] = [];
        const context = await createPinnedScene();
        for (const [camera, id] of [
            [first, 1],
            [second, 2],
            [first, 3],
        ] as const)
            attachControl(camera, canvas, context, {
                shouldHandlePointerDown() {
                    pinnedOrder.push(id);
                    return false;
                },
            });
        for (const listener of pointerDown)
            listener({
                button: 0,
                pointerType: "mouse",
                pointerId: 1,
                clientX: 0,
                clientY: 0,
            });
        const scene = new SceneLowerer(new LoweringContext()).lowerCore()
            .source;
        assert.match(
            runNativeFixture(tools!, "camera-scene-delta-check", {
                flags: ["/DSDL_STATIC_LIB", "/DBBLITE_HAS_UI=0"],
                files: {
                    ...cameraFiles(true),
                    "scene-callback-delta.hpp": `namespace bbl {\n${cppFunction(scene, "double scene_callback_delta(")}\n${lowerSceneBeforeRenderDispatch(new LoweringContext())}\n}\nconst std::vector<int> pinned_camera_input_order{${pinnedOrder.join(",")}};\n`,
                },
                libraries: ["SDL3.lib"],
            }),
            /camera-scene-delta-check: ok/,
        );
    },
);

test(
    "borrowed pointer identity and camera deferral survive drag and release",
    { skip: !tools },
    () => {
        assert.match(
            runNativeFixture(tools!, "js-callback/editor-pointer-check", {
                files: cameraFiles(false),
                libraries: ["SDL3.lib"],
            }),
            /editor-pointer-check: ok/,
        );
    },
);

test(
    "SceneNode dispatch retains concrete dirty writers and imported root bounds",
    { skip: !tools },
    () => {
        assert.match(
            runNativeFixture(tools!, "js-callback/scene-node-transform-check", {
                files: {
                    "bblite/upstream/pinned_world_transform.hpp":
                        pinnedWorldTransformHeader(new LoweringContext()),
                    "scene-node-transforms.hpp": `namespace bbl { ${sceneNodeTransformsSource(true)} }`,
                },
            }),
            /scene-node-transform-check: ok/,
        );
    },
);

test(
    "source task execution retains dispatch order, dynamic offsets, submission cleanup and preparation",
    { skip: !tools },
    () => {
        const context = new LoweringContext();
        const task = "src/compute/compute-task.ts";
        assert.equal(
            runNativeFixture(tools!, "compute-task-execution-check", {
                flags: OFFSCREEN_FLAGS,
                prelude: [
                    lowerComputeDispatch(context).source,
                    lowerComputeTask(context, true).source,
                    lowerComputeTaskExecution(context).source,
                    lowerComputeFrameGraph(context).source,
                    pinnedErrorsCpp({
                        dispatch_size: pinnedError(
                            "ComputeDispatch: ${a0} workgroup dimension must be an integer in [0, ${a1}], received ${a2}x${a3}x${a4}.",
                        ),
                        dispatch_binding_set: pinnedError(
                            "ComputeDispatch: binding set belongs to a different ComputeShader.",
                        ),
                        dynamic_binding: pinnedError(
                            'ComputeDispatch: binding "${a0}" is not a dynamic buffer binding.',
                        ),
                        dynamic_alignment: pinnedError(
                            'ComputeDispatch: dynamic offset for "${a0}" must be a non-negative multiple of ${a1}.',
                        ),
                        dynamic_range: pinnedError(
                            'ComputeDispatch: dynamic offset for "${a0}" exceeds the bound buffer range.',
                        ),
                        shader_disposed: pinnedError(
                            'ComputeShader "${a0}" has been disposed.',
                            {
                                module: "src/compute/compute-shader.ts",
                                name: "_assertComputeShaderLive",
                            },
                        ),
                        record_disposed: pinnedError(
                            'ComputeTask "${a0}" has been disposed.',
                            { module: task, name: "createComputeTask" },
                        ),
                        add_disposed: pinnedError(
                            'ComputeTask "${a0}" has been disposed.',
                            { module: task, name: "addComputeDispatch" },
                        ),
                        add_engines: pinnedError(
                            'ComputeTask "${a0}" and its dispatch belong to different engines.',
                        ),
                        submit_engines: pinnedError(
                            "submitComputeTasks requires tasks from the same engine.",
                        ),
                        submit_unrecorded: pinnedError(
                            'ComputeTask "${a0}" must be recorded and active before direct submission.',
                        ),
                        submit_recording: pinnedError(
                            "submitComputeTasks cannot run while a frame is being recorded.",
                        ),
                        prepare_disposed: pinnedError(
                            'ComputeTask "${a0}" has been disposed.',
                            { module: task, name: "prepareComputeTask" },
                        ),
                    }),
                ].join("\n"),
            }),
            "",
        );
    },
);

test(
    "source mip task validates, prepares once, records ordered levels, and retains disposal semantics",
    { skip: !tools },
    () => {
        const context = new LoweringContext();
        assert.equal(
            runNativeFixture(tools!, "compute-texture-mipmaps-check", {
                flags: [...OFFSCREEN_FLAGS, "/DBBLITE_GPU_TASK_TIMING=1"],
                files: {
                    "bblite/upstream/compute_texture_sampling.hpp":
                        computeTextureSamplingHeader(context),
                },
                prelude: [
                    lowerComputeTextureMipmaps(context).source,
                    lowerComputeFrameGraph(context).source,
                    pinnedErrorsCpp({
                        mip_empty: pinnedError(
                            "Compute storage texture mipmap task requires at least one resource.",
                        ),
                        mip_resources: pinnedError(
                            "Compute storage texture mipmap task requires same-engine sampled 2D filterable-float resources created with mipMaps: true; rgba8snorm also requires texture-formats-tier1.",
                        ),
                        mip_disposed: pinnedError(
                            'Compute storage texture mipmap task "${a0}" contains a disposed resource.',
                        ),
                    }),
                ].join("\n"),
            }),
            "",
        );
    },
);

test(
    "a compute uniform writer stores its fields and refuses an f16 one as the pin does without its f16 module",
    { skip: !tools },
    () => {
        const { source } = lowerComputeUniformWriter(new LoweringContext());
        assert.doesNotMatch(source, /f16/i);
        assert.equal(
            runNativeFixture(tools!, "compute-uniform-writer-check", {
                flags: OFFSCREEN_FLAGS,
                prelude: [
                    source,
                    pinnedErrorsCpp({
                        f16_field: pinnedError(
                            "ComputeUniformWriter: f16 fields require createComputeUniformF16Writer.",
                        ),
                        f16_write: pinnedError(
                            "ComputeUniformWriter: f16 writes require createComputeUniformF16Writer.",
                        ),
                    }),
                ].join("\n"),
            }),
            "",
        );
    },
);

test(
    "pinned GPU timer preserves async enable, capacity, readback, failure and disable semantics",
    { skip: !tools },
    () => {
        assert.equal(
            runNativeFixture(tools!, "gpu-task-timing-check", {
                flags: OFFSCREEN_FLAGS,
                prelude: lowerGpuTaskTiming(new LoweringContext()).source,
            }).trim(),
            "timing policy passed",
        );
    },
);

test(
    "storage readback source coalesces, serializes, reuses staging and rejects invalid lifetimes",
    { skip: !tools },
    () => {
        const context = new LoweringContext();
        assert.equal(
            runNativeFixture(tools!, "storage-readback-check", {
                flags: OFFSCREEN_FLAGS,
                prelude: [
                    lowerStorageBuffer(context, true).source,
                    lowerStorageReadback(context).source,
                ].join("\n"),
            }),
            "",
        );
    },
);

test(
    "a depth-pyramid task reads its source each frame it executes",
    { skip: !tools },
    () => {
        const shared = readFileSync("native/src/pal_gpu_shared.cpp", "utf8");
        runNativeFixture(tools!, "depth-pyramid-source-check", {
            flags: ["/Inative/src"],
            prelude: [
                "#include <algorithm>",
                '#include "pal_gpu_target_lifetimes.hpp"',
                "namespace bbl::pal {",
                ...[
                    "bool geometry_depth_read(",
                    "bool geometry_depth_is_sampled(",
                    "bool geometry_depth_is_borrowed(",
                ].map((signature) => cppFunction(shared, signature)),
                "}",
            ].join("\n"),
        });
    },
);

test(
    "native recovery keeps callback snapshots, identities, failure and disposal state",
    { skip: !tools },
    () => {
        const context = new LoweringContext();
        const core = new EngineLowerer(context).lowerCore().source;
        assert.match(
            runNativeFixture(tools!, "device-recovery-check", {
                files: {
                    "recovery.hpp":
                        lowerDeviceRecovery(context).source +
                        lowerEngineDisposal(context).source +
                        `namespace bbl { ${cppFunction(core, "void stop_engine(Engine& engine)")} }`,
                },
            }),
            /device-recovery: ok/,
        );
    },
);

test(
    "Dawn keeps steady PBR groups and only refreshes a group sampling the replaced AO output",
    { skip: !tools },
    () => {
        runNativeFixture(tools!, "ssao-pbr-binding-check", {
            flags: ["/DBBLITE_HAS_MATERIAL_PLUGIN_TEXTURES=1"],
            files: {
                "draw-cache.hpp": [
                    cppFunction(
                        readFileSync("native/src/pal_dawn_scene.hpp", "utf8"),
                        "inline bool rows_declare(",
                    ),
                    cppFunction(
                        readFileSync(
                            "native/src/pal_dawn_scene_variants.cpp",
                            "utf8",
                        ),
                        "DawnDrawState& ensure_pinned_draw_bindings(",
                    ),
                ].join("\n"),
            },
        });
    },
);

test(
    "generated math headers link across translation units and match the pinned runtime",
    { skip: !tools },
    async () => {
        interface Vector {
            x: number;
            y: number;
            z: number;
        }
        const { createQuatFromLookDirectionRH } = await importPinnedModule<{
            createQuatFromLookDirectionRH(
                this: void,
                forward: Vector,
                up: Vector,
            ): Vector & { w: number };
        }>("math/create-quat-from-look-direction-rh.js");
        const context = new LoweringContext();
        const rows = runNativeFixture(tools!, "pinned-look-direction-check", {
            files: {
                "bblite/upstream/pinned_look_direction.hpp":
                    pinnedLookDirectionHeader(context),
                "bblite/upstream/pinned_vec3.hpp": pinnedVec3Header(context),
            },
            sources: ["test/fixtures/pinned-math-link-peer.cpp"],
        })
            .trim()
            .split(/\r?\n/)
            .map((row) => row.split(",").map(Number));
        // The cases of the fixture, in its order.
        const expected = [
            [
                { x: 0, y: 0, z: 1 },
                { x: 0, y: 1, z: 0 },
            ],
            [
                { x: 3, y: -2, z: 8 },
                { x: 0.2, y: 4, z: -1 },
            ],
            [
                { x: 0, y: 0, z: 0 },
                { x: 0, y: 1, z: 0 },
            ],
            [
                { x: 0, y: 1, z: 0 },
                { x: 0, y: 2, z: 0 },
            ],
            [
                { x: 1e100, y: -2e100, z: 3e100 },
                { x: -4e99, y: 5e99, z: 6e99 },
            ],
        ].map(([forward, up]) => {
            const { x, y, z, w } = createQuatFromLookDirectionRH(forward!, up!);
            return [x, y, z, w];
        });
        assert.equal(rows.length, expected.length);
        for (const [index, wanted] of expected.entries())
            for (const [component, value] of wanted.entries())
                assert.ok(
                    Math.abs(rows[index]![component]! - value) <=
                        1e-12 * Math.max(1, Math.abs(value)),
                    `case ${index} component ${component}: ${rows[index]![component]} != ${value}`,
                );
    },
);

interface Geometry {
    vertexCount: number;
    textureWidth: number;
    textureHeight: number;
    boundMin: number[];
    boundMax: number[];
    positions: Float32Array;
    centersRGBA: Float32Array;
    covARGBA: Float32Array;
    covBRGBA: Float32Array;
    colorsRGBA: Float32Array;
}

interface Cloud {
    splatsData: ArrayBuffer;
    boundMin: number[];
    boundMax: number[];
    position: { x: number; y: number; z: number };
    scaling: { x: number; y: number; z: number };
    _sortDepthTransform: Float32Array;
    updateData(buffer: ArrayBuffer): void;
}

/** Only GPU allocation/upload and worker transport are seams. The actual pin
 * builds, updates and bakes the cloud, including source-buffer ownership. */
async function pinnedLifecycle(output: string): Promise<void> {
    const { buildSplatGeometry } = await importPinnedModule<{
        buildSplatGeometry(this: void, buffer: ArrayBuffer): Geometry;
    }>("loader-splat/splat-data.js");
    const { createGaussianSplattingMesh } = await importPinnedModule<{
        createGaussianSplattingMesh(
            this: void,
            engine: unknown,
            name: string,
            geometry: Geometry,
            worker: unknown,
            parsed: { data: ArrayBuffer },
        ): Cloud;
    }>("mesh/GaussianSplatting/gaussian-splatting-mesh.js");
    const { bakeCurrentTransformIntoVertices } = await importPinnedModule<{
        bakeCurrentTransformIntoVertices(this: void, mesh: Cloud): void;
    }>("mesh/GaussianSplatting/gaussian-splatting-bake.js");
    const textures: Float32Array[] = [];
    const events: string[] = [];
    let positions = new Float32Array();
    const queue = {
        writeBuffer() {},
        writeTexture(
            destination: { texture: { index: number } },
            bytes: ArrayBuffer,
        ) {
            events.push(`texture${destination.texture.index}`);
            textures[destination.texture.index] = new Float32Array(
                bytes.slice(0),
            );
        },
    };
    const engine = {
        _device: {
            queue,
            createTexture() {
                const index = textures.length;
                textures.push(new Float32Array());
                return { index, createView: () => ({}) };
            },
            createSampler: () => ({}),
            createBuffer({ size }: { size: number }) {
                const bytes = new ArrayBuffer(size);
                return { getMappedRange: () => bytes, unmap() {} };
            },
        },
    };
    const worker = {
        postMessage(message: { p: Float32Array }) {
            events.push("positions");
            positions = message.p.slice();
        },
    };
    const original = new ArrayBuffer(64);
    const floats = new Float32Array(original);
    floats.set([1, 2, 3, 1, 2, 0.5], 0);
    floats.set([-4, 5, -6, 0.25, 0.75, 1.25], 8);
    const bytes = new Uint8Array(original);
    bytes.set([10, 80, 160, 220, 255, 128, 128, 128], 24);
    bytes.set([250, 120, 30, 180, 128, 255, 128, 128], 56);
    writeFileSync(join(output, "initial.bin"), bytes);
    const geometry = buildSplatGeometry(original);
    const cloud = createGaussianSplattingMesh(
        engine,
        "cloud",
        geometry,
        worker,
        { data: original },
    );
    const capture = (name: string) => {
        const chunks = [
            new Uint32Array([
                geometry.vertexCount,
                geometry.textureWidth,
                geometry.textureHeight,
            ]),
            new Float32Array([...cloud.boundMin, ...cloud.boundMax]),
            positions,
            ...textures,
        ];
        writeFileSync(
            join(output, `${name}.bin`),
            Buffer.concat(
                chunks.map((v) =>
                    Buffer.from(v.buffer, v.byteOffset, v.byteLength),
                ),
            ),
        );
    };
    capture("stage0");
    assert.equal(cloud.splatsData, original);
    assert.throws(() => {
        cloud.splatsData = new ArrayBuffer(64);
    }, TypeError);
    assert.equal(
        cloud.splatsData,
        original,
        "getter-only rows cannot be replaced by assignment",
    );
    const oldPayload = textures.map((t) => t.slice());
    floats[1]! -= 2;
    writeFileSync(join(output, "mutated.bin"), bytes);
    assert.deepEqual(
        textures,
        oldPayload,
        "a buffer write is not an updateData upload",
    );
    const update = (buffer: ArrayBuffer) => {
        events.length = 0;
        cloud._sortDepthTransform.fill(1);
        cloud.updateData(buffer);
        assert.deepEqual(events, [
            "texture0",
            "texture1",
            "texture2",
            "texture3",
            "positions",
        ]);
        assert.deepEqual([...cloud._sortDepthTransform], [0, 0, 0, 0]);
        assert.equal(cloud.splatsData, buffer);
        assert.equal(textures.length, 4, "updates retain texture objects");
    };
    update(original);
    capture("stage1");
    const replacement = original.slice(0);
    new Float32Array(replacement)[8] = 7;
    writeFileSync(join(output, "replacement.bin"), new Uint8Array(replacement));
    update(replacement);
    capture("stage2");
    assert.equal(
        new Float32Array(original)[8],
        -4,
        "replacement preserves old aliases",
    );
    for (const [length, message] of [
        [96, "GS vertex count mismatch"],
        [0, pinnedError("splat buffer is empty")],
        [65, "multiple of 4"],
    ] as const) {
        events.length = 0;
        assert.throws(
            () => cloud.updateData(new ArrayBuffer(length)),
            new RegExp(message),
        );
        assert.equal(cloud.splatsData, replacement);
        assert.deepEqual(
            events,
            [],
            "rejection precedes uploads and worker messages",
        );
    }
    const trailing = new Uint8Array(68);
    trailing.set(new Uint8Array(replacement));
    update(trailing.buffer);
    capture("stage3");
    const beforeBake = cloud.splatsData;
    const beforeBytes = beforeBake.slice(0);
    cloud.position.x = 3;
    cloud.position.y = 4;
    cloud.position.z = 5;
    cloud.scaling.x = cloud.scaling.y = cloud.scaling.z = 2;
    bakeCurrentTransformIntoVertices(cloud);
    capture("stage4");
    assert.notEqual(cloud.splatsData, beforeBake);
    assert.deepEqual(beforeBake, beforeBytes);
    writeFileSync(join(output, "baked.bin"), new Uint8Array(cloud.splatsData));
}

test(
    "native splat CPU updates and bake match the pin across shared and replaced buffers",
    { skip: !tools },
    async () => {
        const output = resolve("artifacts/splat-data-check");
        mkdirSync(output, { recursive: true });
        await pinnedLifecycle(output);
        const lowerer = new SplatLowerer(new LoweringContext());
        const files: Record<string, string> = {
            "bblite/upstream/pinned_errors.hpp": pinnedErrorsCpp({
                empty_splat: pinnedError("splat buffer is empty"),
            }),
            "bblite/upstream/pinned_world_transform.hpp":
                pinnedWorldTransformHeader(new LoweringContext()),
        };
        for (const [name, lowered] of [
            ["splat_geometry", lowerer.lowerGeometry()],
            ["splat_sort", lowerer.lowerSort()],
            [
                "splat_loader",
                lowerer.lowerLoader({
                    retainRows: true,
                    containers: new Map(),
                }),
            ],
            ["splat_bake", lowerer.lowerBake()],
        ] as const) {
            if (lowered.header)
                files[`bblite/upstream/${name}.hpp`] = lowered.header;
            files[`${name}.cpp`] = lowered.source;
        }
        assert.match(
            runNativeFixture(tools!, "splat-data-check", {
                files,
                args: [output],
            }),
            /splat-data-check: ok/,
        );
    },
);

/** The node particle program of a corpus scene, `edit` applied to its text. */
function corpusParticleProgram(
    scene: string,
    edit = (source: string) => source,
) {
    const fileName = resolve(
        `corpus/babylon-lite/lab/lite/src/lite/${scene}.ts`,
    );
    return {
        fileName,
        program: compileIrSource(edit(readFileSync(fileName, "utf8")), {
            fileName,
        }).nodeParticles!,
    };
}

/** The node particle program of a corpus scene, baked by the pin. */
async function corpusParticles(scene: string) {
    const { program } = corpusParticleProgram(scene);
    return { program, bake: await bakeNodeParticles(program) };
}

// The scene registers its set stopped to seek and started to play: its search parameter decides at run time.
for (const [index, autoStart] of [false, true].entries())
    test(
        `authored moving-emitter modes carry pinned build facts without freezing native steps (autoStart ${autoStart})`,
        { skip: !tools },
        async () => {
            const { program, bake } = await corpusParticles("scene302");
            assert.equal(program.sets[0]!.native, true);
            assert.deepEqual(program.steps, []);
            assert.equal(program.registrations[index]!.autoStart, autoStart);
            assert.deepEqual(bake.systems, []);
            assert.equal(bake.live.length, 1);
            const live = bake.live[0]!;
            assert.equal(live.provider, true);
            assert.equal(live.facts.hooks._prepareFrame, true);
            assert.equal(live.facts.hooks._seedLocalPosition, true);
            assert.equal(live.facts.capacity, 640);
            assert.equal(live.facts.updateSpeed, 1 / 60);
            assert.equal(live.facts.updateSteps, 1);
            assert.equal(live.texture.sceneAssigned, true);
            assert.equal(live.texture.width, 64);
            assert.equal(live.texture.height, 64);
            const context = new LoweringContext();
            const particle = new NodeParticleLowerer(context).lower(
                [
                    {
                        bake: {
                            set: 0,
                            system: 0,
                            capacity: live.facts.capacity,
                            blendMode: live.facts.blendMode,
                            billboardMode: live.facts.billboardMode,
                            isBillboardBased: live.facts.isBillboardBased,
                            renderingGroupId: live.facts.renderingGroupId,
                            creationOrder: live.facts.creationOrder,
                            translationPivot: live.facts.translationPivot,
                            textureMask: live.facts.textureMask,
                            updateSpeed: live.facts.updateSpeed,
                            stepIsIdentity: false,
                            texture: live.texture,
                            spriteSheet: null,
                            alive: 0,
                            positions: [],
                            colors: [],
                            rotations: [],
                            frames: null,
                        },
                        exactBlend: false,
                        textureAsset: "fixture.png",
                        live: {
                            graph: live.graph,
                            facts: live.facts,
                            provider: true,
                        },
                    },
                ],
                [],
                [
                    {
                        systems: [{ set: 0, system: 0 }],
                        autoStart,
                    },
                ],
            );
            const billboard = new BillboardLowerer(context).lowerCore();
            assert.match(
                runNativeFixture(
                    tools!,
                    "node-particle-provider-bridge-check",
                    {
                        variant: autoStart ? "live" : "frozen",
                        flags: [`/DAUTO_START=${autoStart ? 1 : 0}`],
                        files: {
                            "bblite/upstream/node_particles.hpp":
                                particle.header,
                            "bblite/upstream/billboard_system.hpp":
                                billboard.header,
                            "bblite/upstream/sprite_layer.hpp":
                                new SpriteLowerer(context).lowerCore().header,
                            "bblite/upstream/pinned_surface.hpp":
                                pinnedSurfaceHeader(context),
                            // The one generator capability the billboard header tests.
                            "bblite/upstream/render_capabilities.hpp":
                                "#pragma once\n#define BBLITE_FLOATING_ORIGIN 0\n",
                            "node_particles.cpp": particle.source,
                            "billboard_system.cpp": billboard.source,
                        },
                    },
                ),
                /provider-bridge-check: ok/,
            );
        },
    );

type Columns = Record<
    NodeParticleColumn,
    Float32Array | Float64Array | Uint32Array
>;

interface System {
    buffer: Columns & { alive: number; _nextId: number };
    texture: { width: number; height: number };
    blendMode: number;
}

interface Bridge {
    layer: { count: number; _instanceData: Float32Array };
}

test(
    "native particle continuation preserves runtime sizing, typed columns, composition and zero-speed updates",
    { skip: !tools },
    async () => {
        const { bake } = await corpusParticles("scene300");
        const live = bake.live[0]!;
        assert.ok(live.snapshot);
        assert.equal(live.snapshot.alive, 90);
        const { graph, facts, snapshot } = live;
        const entries: NodeParticleSystemEmit[] = [0, 1].map((set) => ({
            bake: { ...bake.systems[0]!, set, blendMode: set === 0 ? 3 : 4 },
            exactBlend: true,
            textureAsset: "fixture.png",
            continuation: { graph, facts: { ...facts, set }, snapshot },
        }));
        entries.push({
            bake: { ...bake.systems[0]!, set: 2, blendMode: 4 },
            exactBlend: true,
            textureAsset: "fixture.png",
            live: { graph, facts: { ...facts, set: 2 } },
        });
        const context = new LoweringContext();
        const mapping = {
            exact: true,
            pixelsPerUnit: 220,
            originPx: [0, 0],
            invertY: true,
        } as const;
        const particle = new NodeParticleLowerer(context).lower(entries, [
            {
                ...mapping,
                systems: [
                    { set: 0, system: 0 },
                    { set: 1, system: 0 },
                ],
                autoStart: false,
                retainFrozen: true,
            },
            {
                ...mapping,
                systems: [{ set: 2, system: 0 }],
                autoStart: true,
                bridges: true,
            },
        ]);
        const sprite = new SpriteLowerer(context).lowerCore();
        const { buildNodeParticleSet } = await importPinnedModule<{
            buildNodeParticleSet(
                this: void,
                engine: object,
                scene: object,
                graph: object,
                options: object,
            ): Promise<{ systems: System[] }>;
        }>("particle/node/npe-build.js");
        const { animateParticleSystem } = await importPinnedModule<{
            animateParticleSystem(
                this: void,
                system: System,
                ratio: number,
            ): void;
        }>("particle/particle-system.js");
        const api = await importPinnedModule<{
            createParticleSprite2DBridge(
                this: void,
                system: System,
                options: object,
            ): Bridge;
            syncParticleSprite2DBridge(this: void, bridge: Bridge): void;
        }>("particle/particle-sprite-2d.js");
        const expected: string[] = [];
        for (const [sample, [width, height]] of [
            [1280, 720],
            [800, 600],
        ].entries()) {
            for (const set of [0, 1]) {
                const built = await buildNodeParticleSet(
                    {},
                    {},
                    {
                        ...graph,
                        blocks: new Map(
                            graph.blocks.map((block) => [block.id, block]),
                        ),
                    },
                    { emitter: { x: 0, y: 0, z: 0 } },
                );
                const system = built.systems[0]!;
                Object.assign(system, snapshot.scalars);
                system.texture = { width: 128, height: 64 };
                system.buffer.alive = snapshot.alive;
                system.buffer._nextId = snapshot.nextId;
                for (const name of Object.keys(
                    snapshot.columns,
                ) as NodeParticleColumn[])
                    system.buffer[name].set(snapshot.columns[name]!);
                const buffer = system.buffer;
                buffer.posX[0] = ((set + 1) * 100 - width! * 0.5) / 220;
                buffer.posY[0] = (height! * 0.72 - 96) / 220;
                buffer.size[0] = 64 / 220;
                buffer.scaleX[0] = 1;
                buffer.scaleY[0] = 1;
                buffer.age[599] = 0.123456789012345;
                buffer.id[599] = -1;
                const bridge = api.createParticleSprite2DBridge(system, {
                    pixelsPerUnit: 220,
                    originPx: [width! * 0.5, height! * 0.72],
                });
                for (let frame = 0; frame < 2; frame++) {
                    if (frame === 1) {
                        // Zero speed still kills an expired particle and swap-removes its columns.
                        buffer.lifeTime[0] = 0;
                        animateParticleSystem(system, 1);
                    }
                    api.syncParticleSprite2DBridge(bridge);
                    expected.push(
                        `const std::vector<float> expected_${sample}_${set}_${frame}{${Array.from(bridge.layer._instanceData.slice(0, 13)).map(floatLiteral).join(", ")}};`,
                    );
                    assert.equal(bridge.layer.count, 90 - frame);
                }
            }
        }

        const files = {
            "bblite/upstream/node_particles.hpp": particle.header,
            "bblite/upstream/sprite_layer.hpp": sprite.header,
            "node_particles.cpp": particle.source,
            "sprite_layer.cpp": sprite.source,
            "expected.hpp": expected.join("\n"),
        };
        for (const sample of ["0", "1"])
            assert.match(
                runNativeFixture(tools!, "node-particle-continuation-check", {
                    files,
                    args: [sample],
                }),
                /continuation-check: ok/,
            );
    },
);

// Scene 301 pushes its MultiplyAdd system into the Multiply set. Without the
// Multiply system's warm-up, one binding walks a system the renderer
// animates beside one the scene froze.
for (const state of ["baked", "continued"] as const)
    test(
        `one pure-2D binding animates a live system beside a ${state} one as the pin does`,
        { skip: !tools },
        async () => {
            const FRAMES = 40;
            const [frozenX, frozenY] = [900, 360];
            const { program, fileName } = corpusParticleProgram(
                "scene301",
                (source) => {
                    const warmUp =
                        /^function seedOneParticle\([^]*?\): void \{\n([^]*?)\n\}\n/m.exec(
                            source,
                        )![1]!;
                    const [x, y] =
                        state === "continued"
                            ? ["multiplyAddX", "centerY"]
                            : [frozenX, frozenY];
                    return [
                        [
                            "seedOneParticle(multiply, multiplyX, centerY);",
                            `const system = multiplyAdd, x = ${x}, y = ${y};`,
                        ],
                        [
                            "seedOneParticle(multiplyAdd, multiplyAddX, centerY);",
                            warmUp,
                        ],
                        ["autoStart: false,", ""],
                    ].reduce((text, [from, to]) => {
                        assert.equal(text.split(from!).length, 2, from);
                        return text.replace(from!, () => to!);
                    }, source);
                },
            );
            const { systems, sprite2d } = await bakeNodeParticleSystems(
                program,
                new Map(),
                { fileName },
            );
            const context = new LoweringContext();
            const particle = new NodeParticleLowerer(context).lower(
                systems,
                // The fixture moves each bridge's origin every frame.
                sprite2d.map((binding) => ({ ...binding, bridges: true })),
            );
            const sprite = new SpriteLowerer(context).lowerCore();
            const output = runNativeFixture(
                tools!,
                "node-particle-mixed-bridge-check",
                {
                    variant: state,
                    flags: [`/DCONTINUED=${state === "continued" ? 1 : 0}`],
                    files: {
                        "bblite/upstream/node_particles.hpp": particle.header,
                        "bblite/upstream/sprite_layer.hpp": sprite.header,
                        "node_particles.cpp": particle.source,
                        "sprite_layer.cpp": sprite.source,
                    },
                    args: [`${FRAMES}`, `${frozenX}`, `${frozenY}`],
                },
            );
            const expected = await pinnedMixedBridges(
                systems.find((entry) => entry.live)!.live!.graph,
                FRAMES,
                frozenX,
                frozenY,
            );
            // The live system emits; the settled one keeps its particle.
            assert.match(expected.at(-1)!, /^[1-9][^|]*[|] 1 /);
            assert.deepEqual(
                output
                    .trim()
                    .split(/\r?\n/)
                    .map((frame) =>
                        frame
                            .split(" | ")
                            .map((layer) =>
                                layer.split(" ").map(Number).join(" "),
                            )
                            .join(" | "),
                    ),
                expected,
            );
        },
    );

/**
 * The layers of the edited Scene 301 after each frame of the pin's own
 * registrar: `graph` built twice, its second system warmed up as the scene
 * does and composed into the first set.
 */
async function pinnedMixedBridges(
    graph: LiveGraph,
    frames: number,
    frozenX: number,
    frozenY: number,
): Promise<string[]> {
    interface MixedSystem extends System {
        updateSpeed: number;
        emitRate: number;
    }
    interface Layer {
        count: number;
        _instanceData: Float32Array;
    }
    const { buildNodeParticleSet } = await importPinnedModule<{
        buildNodeParticleSet(
            this: void,
            engine: object,
            scene: object,
            graph: object,
        ): Promise<{ systems: MixedSystem[] }>;
    }>("particle/node/npe-build.js");
    const { startParticleSystem, animateParticleSystem } =
        await importPinnedModule<{
            startParticleSystem(this: void, system: MixedSystem): void;
            animateParticleSystem(
                this: void,
                system: MixedSystem,
                ratio: number,
            ): void;
        }>("particle/particle-system.js");
    const { registerNodeParticleSet2DWithBlendModes } =
        await importPinnedModule<{
            registerNodeParticleSet2DWithBlendModes(
                this: void,
                renderer: object,
                set: { systems: MixedSystem[] },
                options: object,
            ): { bridges: { layers: Layer[]; originPx: number[] }[] };
        }>("particle/particle-sprite-2d-blend-modes.js");
    const build = async (blendMode: number) => {
        const set = await buildNodeParticleSet(
            {},
            {},
            {
                ...graph,
                blocks: new Map(graph.blocks.map((block) => [block.id, block])),
            },
        );
        const system = set.systems[0]!;
        system.blendMode = blendMode;
        system.texture = { width: 128, height: 128 };
        return { set, system };
    };
    const random = Math.random;
    try {
        const { set } = await build(3);
        const { system: frozen } = await build(4);
        let seed = 1;
        Math.random = () => {
            const value = Math.sin(seed++) * 10000;
            return value - Math.floor(value);
        };
        frozen.emitRate = 60;
        frozen.updateSpeed = 1 / 60;
        startParticleSystem(frozen);
        animateParticleSystem(frozen, 1);
        assert.equal(frozen.buffer.alive, 1);
        frozen.updateSpeed = 0;
        const columns = {
            posX: frozenX,
            posY: frozenY,
            size: 256,
            scaleX: 1,
            scaleY: 1,
            angle: 0,
            colorR: 0.3,
            colorG: 0.8,
            colorB: 0.45,
            colorA: 1,
        };
        for (const [name, value] of Object.entries(columns))
            frozen.buffer[name as keyof typeof columns][0] = value;
        set.systems.push(frozen);
        let state = 1;
        Math.random = () => {
            state = (state + 0x6d2b79f5) | 0;
            let t = Math.imul(state ^ (state >>> 15), 1 | state);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const hooks: ((deltaMs: number) => void)[] = [];
        const { bridges } = registerNodeParticleSet2DWithBlendModes(
            {
                // Every layer reads as attached: no device builds a pipeline.
                layers: { includes: () => true },
                _beforeUpdate: hooks,
                _disposeCallbacks: [],
            },
            set,
            { invertY: false, layer: { opacity: 0.75, order: 10 } },
        );
        return Array.from({ length: frames }, (_, frame) => {
            bridges.forEach((bridge, index) => {
                bridge.originPx[index] = frame;
            });
            for (const hook of hooks) hook(1000 / 60);
            return bridges
                .flatMap((bridge) => bridge.layers)
                .map((layer) =>
                    [
                        layer.count,
                        ...layer._instanceData.slice(0, layer.count * 13),
                    ].join(" "),
                )
                .join(" | ");
        });
    } finally {
        Math.random = random;
    }
}
