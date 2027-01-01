/**
 * The uniform blocks of the reflections, their composite and the cube
 * prefilter, and the planes and spheres of the thin-instance cull, against
 * what the pin's own code writes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedMat4InvertHeader } from "../src/lowering/pinned-mat4-invert.js";
import { pinnedTextureHeader } from "../src/lowering/pinned-texture.js";
import {
    prefilterCubeParamsHeader,
    ssrUniformsHeader,
} from "../src/lowering/ssr-uniforms-lowerer.js";
import { ssrValidationHeader } from "../src/lowering/ssr-validation-lowerer.js";
import { thinInstanceCullHeader } from "../src/lowering/thin-instance-cull-lowerer.js";
import {
    importPinnedModule,
    importPinnedModuleWithExports,
} from "../src/pinned-shader-composer.js";
import {
    createRecordingDevice,
    writtenFloats,
} from "../src/recording-device.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

const body = (header: string): string =>
    header
        .replace("#pragma once", "")
        .replace(/#include <bblite\/(?:upstream|features)\/.*\n/g, "")
        .replace(/#include "pal_.*\n/g, "");
const lanes = (values: Iterable<number>): string =>
    `{${Array.from(values, (value) => `static_cast<float>(${value.toExponential()})`).join(", ")}}`;
/** Prints `values` as one line \`rows\` reads back. */
const PRINT = `template <class Values> void print(const Values& values) {
    const char* gap = "";
    for (const float value : values) { std::printf("%s%.17g", gap, value); gap = " "; }
    std::printf("\\n");
}
`;
const rows = (output: string): number[][] =>
    output
        .trim()
        .split(/\r?\n/)
        .map((line) => line.split(" ").map(Number));

const FACTORY_DEVICE = [
    "createBuffer",
    "createTexture",
    "createSampler",
    "createShaderModule",
    "createBindGroupLayout",
    "createPipelineLayout",
    "createRenderPipeline",
    "createComputePipeline",
    "createBindGroup",
    "createCommandEncoder",
] as const;

interface PinTask {
    enabled: boolean;
    environmentIntensity: number;
    outputTexture: object;
    record(): void;
    execute(): number;
}

test(
    "the reflections, their composite and the cube prefilter pack the pin's blocks, and a disabled task clears as the pin does",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const { createArcRotateCamera, getProjectionMatrix, getViewMatrix } = {
            ...(await importPinnedModule<{
                createArcRotateCamera(
                    this: void,
                    alpha: number,
                    beta: number,
                    radius: number,
                    target: object,
                ): object;
            }>("camera/arc-rotate.js")),
            ...(await importPinnedModule<{
                getProjectionMatrix(
                    this: void,
                    camera: object,
                    aspect: number,
                ): Float32Array;
                getViewMatrix(this: void, camera: object): Float32Array;
            }>("camera/camera.js")),
        };
        const { createScreenSpaceReflectionTask } = await importPinnedModule<{
            createScreenSpaceReflectionTask(
                this: void,
                config: object,
                engine: object,
            ): PinTask;
        }>("post-process/screen-space-reflections.js");
        const { createScreenSpaceReflectionCompositeTask } =
            await importPinnedModule<{
                createScreenSpaceReflectionCompositeTask(
                    this: void,
                    config: object,
                    engine: object,
                ): PinTask;
            }>("post-process/screen-space-reflection-composite.js");
        const { prefilterCubeTexture } = await importPinnedModule<{
            prefilterCubeTexture(
                this: void,
                engine: object,
                cube: object,
                options?: object,
            ): object;
        }>("texture/prefilter-cube-texture.js");

        const { device, encoder, recorder } = createRecordingDevice({
            producer: "screen-space reflection block test",
            device: FACTORY_DEVICE,
            queue: ["writeBuffer", "submit"],
            encoder: ["beginRenderPass", "beginComputePass", "finish"],
            renderPass: ["setPipeline", "setBindGroup", "draw", "end"],
            computePass: [
                "setPipeline",
                "setBindGroup",
                "dispatchWorkgroups",
                "end",
            ],
        });
        const engine = {
            _device: device,
            _currentEncoder: encoder,
            _format: "bgra8unorm",
            canvas: { width: 200, height: 120 },
        };
        const width = 200;
        const height = 120;
        const target = (format: string, mipLevelCount = 1) => ({
            _descriptor: { samples: 1, format },
            _width: width,
            _height: height,
            _colorTexture: device.createTexture({
                size: { width, height },
                format,
                mipLevelCount,
                usage: 0,
            }),
        });
        const depth = device.createTexture({
            size: { width, height },
            format: "depth32float",
            usage: 0,
        });
        const pyramid = device.createTexture({
            size: { width: width / 2, height: height / 2 },
            format: "rg32float",
            usage: 0,
        });
        const camera = createArcRotateCamera(0.4, 1.1, 7, { x: 0, y: 1, z: 0 });
        const inputs = [
            target("rgba16float", 8),
            target("rgba16float"),
            target("rgba8unorm"),
        ];
        const [sourceTexture, normalTexture, reflectivityTexture] = inputs;
        const reflections = createScreenSpaceReflectionTask(
            {
                name: "reflections",
                sourceTexture,
                depthPyramid: {
                    texture: { texture: pyramid, view: pyramid.createView() },
                    source: { texture: depth, view: depth.createView() },
                    width,
                    height,
                },
                normalTexture,
                reflectivityTexture,
                camera,
                maxDistance: 12.5,
                maxSteps: 96,
                thickness: 0.3,
                bias: 0.01,
                edgeFade: 0.1,
                maxRoughness: 0.7,
                roughnessBlur: 0,
                minReflectance: 0.04,
                environment: {
                    specularCubeView: pyramid.createView(),
                    cubeSampler: {},
                    lodGenerationScale: 0.375,
                },
                environmentIntensity: 0.6,
                environmentRotationY: 0.25,
            },
            engine,
        );
        const composite = createScreenSpaceReflectionCompositeTask(
            {
                name: "composite",
                reflections,
                specularTexture: target("rgba16float"),
                strength: 0.8,
            },
            engine,
        );
        const lastWrite = (): number[] =>
            writtenFloats(recorder.bufferWrites.at(-1)!);
        const expected: number[][] = [];
        reflections.record();
        reflections.execute();
        expected.push(lastWrite());
        composite.record();
        for (const change of [
            () => {},
            () => {
                reflections.environmentIntensity = 0;
            },
            () => {
                reflections.environmentIntensity = 0.6;
                reflections.enabled = false;
            },
        ]) {
            change();
            composite.execute();
            expected.push(lastWrite());
        }
        const size = 32;
        const cube = device.createTexture({
            size: { width: size, height: size, depthOrArrayLayers: 6 },
            format: "rgba8unorm",
            mipLevelCount: 6,
            usage: 0,
        });
        const written = recorder.bufferWrites.length;
        prefilterCubeTexture(engine, {
            _texture: cube,
            _view: cube.createView(),
        });
        const prefilter = recorder.bufferWrites.slice(written);
        assert.equal(prefilter.length, 6);
        expected.push(
            ...prefilter.map((write) => [...writtenFloats(write), 0, 0]),
        );

        // Frames of a disabled task: which of them clear the output, over a
        // traced frame and a resize of its inputs.
        const frames = [
            { enabled: false },
            { enabled: false },
            { enabled: true },
            { enabled: false },
            { enabled: false, width: width * 2 },
            { enabled: false },
        ];
        expected.push(
            frames.flatMap((frame) => {
                reflections.enabled = frame.enabled;
                for (const input of inputs)
                    input._width = frame.width ?? input._width;
                const passes = recorder.renderPasses.length;
                reflections.execute();
                return frame.enabled
                    ? []
                    : [recorder.renderPasses.length - passes];
            }),
        );
        assert.deepEqual(expected.at(-1), [1, 0, 1, 1, 0]);

        const context = new LoweringContext();
        const output = runGeneratedProgram(
            nativeTools,
            "ssr-uniforms",
            `#include <bblite/runtime.hpp>
#include <bblite/pal_image.hpp>
#include <cstdio>
#define BBLITE_HAS_DEPTH_PYRAMID 0
#define BBLITE_HAS_PREFILTER_CUBE 0
#undef BBLITE_HAS_SSR
#define BBLITE_HAS_SSR 1
${body(pinnedMat4InvertHeader(context))}
${body(pinnedTextureHeader(context))}
namespace bbl::upstream {
inline double effective_aspect_ratio(const CameraRecord&, double width, double height) { return width / height; }
inline std::array<float, 16> build_scene_projection(const CameraRecord&, double) {
    return ${lanes(getProjectionMatrix(camera, width / height))};
}
inline std::array<float, 16> build_camera_view_matrix(const CameraRecord&) { return ${lanes(getViewMatrix(camera))}; }
}
namespace bbl::pal {
${cppFunction(readFileSync("native/src/pal_gpu_targets.hpp", "utf8"), "inline std::uint32_t render_target_mip_level_count(")}
${cppFunction(readFileSync("native/src/pal_gpu_shared.cpp", "utf8"), "bool environment_cube_present(")}
inline std::vector<std::uint8_t> read_binary_file(const std::string&) { return {}; }
}
${body(ssrUniformsHeader(context))}
${body(ssrValidationHeader(context))}
${body(prefilterCubeParamsHeader(context))}
${body(readFileSync("native/src/pal_gpu_ssr.hpp", "utf8"))}
${PRINT}
using namespace bbl;
int main() {
    Engine engine;
    Scene scene; scene.engine = &engine;
    scene.environment.lod_generation_scale = 0.375f;
    scene.environment.specular_width = 1;
    scene.environment.specular_mip_count = 1;
    scene.environment.specular_faces.resize(6);
    engine.cameras.emplace_back();
    FrameTaskRecord task{};
    task.source_scene = scene.state;
    SsrTaskOptions& options = task.ssr;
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
    options.use_scene_environment = true;
    options.environment_intensity = 0.6;
    options.environment_rotation_y = 0.25;
    const upstream::SsrFrame frame =
        pal::ssr_frame(engine, task, ${width}u, ${height}u, 8u, pal::ssr_environment(task));
    print(pal::pack_ssr_uniforms(options, frame));
    SsrCompositeTaskOptions composite{};
    composite.strength = 0.8;
    print(pal::pack_ssr_composite_uniforms(composite, options, frame));
    options.environment_intensity = 0;
    print(pal::pack_ssr_composite_uniforms(composite, options, frame));
    options.environment_intensity = 0.6;
    options.enabled = false;
    print(pal::pack_ssr_composite_uniforms(composite, options, frame));
    for (std::uint32_t mip = 0; mip < 6u; ++mip)
        print(pal::pack_prefilter_cube_params(${size}u, 6u, mip, true));
    pal::SsrDisabledClear clear{};
    std::uint32_t allocation = 1;
    std::vector<float> clears;
${frames
    .map((frame) =>
        [
            ...(frame.width ? ["    ++allocation;"] : []),
            frame.enabled
                ? "    clear.cleared.reset();"
                : "    clears.push_back(clear.takes(allocation) ? 1.0f : 0.0f);",
        ].join("\n"),
    )
    .join("\n")}
    print(clears);
}
`,
        );
        assert.deepEqual(rows(output), expected);
    },
);

test(
    "the thin-instance cull bounds a mesh and a frustum as the pin does",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const cull = await importPinnedModuleWithExports<{
            writeFrustumPlanes(
                this: void,
                out: Float32Array,
                matrix: Float32Array,
            ): void;
            computeLocalSphere(
                this: void,
                mesh: object,
                out: Float32Array,
            ): boolean;
        }>("mesh/thin-instance-gpu-culling.js", [
            "writeFrustumPlanes",
            "computeLocalSphere",
        ]);
        const matrices = [0.1, 0.7].map((step) =>
            Float32Array.from({ length: 16 }, (_, i) =>
                Math.fround(Math.sin(i + step) * 3.3),
            ),
        );
        const boxes = [
            { min: [-0.1, 0.2, -0.3], max: [1.7, 0.9, 5.1] },
            { min: [1e19, -1e19, 3], max: [2e19, 1e19, 4] },
            { min: [1, 0, 0], max: [0, 1, 1] },
        ].map(({ min, max }) => ({
            min: min.map(Math.fround),
            max: max.map(Math.fround),
        }));
        const expected = [
            ...matrices.map((matrix) => {
                const planes = new Float32Array(24);
                cull.writeFrustumPlanes(planes, matrix);
                return Array.from(planes);
            }),
            ...boxes.map(({ min, max }) => {
                const sphere = new Float32Array(4);
                const bounded = cull.computeLocalSphere(
                    { boundMin: min, boundMax: max },
                    sphere,
                );
                return [...sphere, bounded ? 1 : 0];
            }),
        ];
        const output = runGeneratedProgram(
            nativeTools,
            "thin-instance-cull",
            `#include <bblite/js_data.hpp>
#include <cstdio>
${body(thinInstanceCullHeader(new LoweringContext()))}
${PRINT}
using namespace bbl;
int main() {
    std::array<float, 24> planes{};
${matrices
    .map(
        (
            matrix,
        ) => `    upstream::write_thin_cull_frustum_planes(planes, std::array<float, 16>${lanes(matrix)});
    print(planes);`,
    )
    .join("\n")}
    std::array<float, 5> sphere{};
${boxes
    .map(
        ({ min, max }) => `    sphere = {};
    sphere[4] = upstream::compute_thin_cull_local_sphere(upstream::ThinCullBox{${lanes(min)}, ${lanes(max)}}, sphere) ? 1.0f : 0.0f;
    print(sphere);`,
    )
    .join("\n")}
}
`,
        );
        assert.deepEqual(rows(output), expected);
    },
);

test(
    "instances cull by the box of their mesh's positions, and opaque draws sort by the bounds assigned to it",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const { computeLocalSphere } = await importPinnedModuleWithExports<{
            computeLocalSphere(
                this: void,
                mesh: object,
                out: Float32Array,
            ): boolean;
        }>("mesh/thin-instance-gpu-culling.js", ["computeLocalSphere"]);
        // The program's bounds hold every instance, or where a shader moves the mesh.
        const positions = [-1, 0, -2, 1, 4, 2];
        const assigned = { boundMin: [-90, -1, 30], boundMax: [50, 9, 80] };
        const sphere = (mesh: object): number[] => {
            const out = new Float32Array(4);
            assert.ok(computeLocalSphere(mesh, out));
            return [...out];
        };
        const culled = sphere({
            _cpuPositions: Float32Array.from(positions),
            ...assigned,
        });
        const sorted = sphere(assigned);
        assert.notDeepEqual(culled, sorted);
        const native = (name: string): string =>
            readFileSync(`native/src/${name}`, "utf8");
        const scene = native("pal_sdl_gpu_scene.hpp");
        const cull = native("pal_sdl_gpu_thin_cull.hpp");
        const sort = native("pal_sdl_gpu.cpp");
        const output = runGeneratedProgram(
            nativeTools,
            "mesh-bounding-spheres",
            `#include <bblite/runtime.hpp>
#include <bit>
#include <cstdio>
#include <optional>
${body(thinInstanceCullHeader(new LoweringContext()))}
${PRINT}
using namespace bbl;
std::array<float, 16> mesh_block_world(const Scene&, const Engine&, const MeshRecord&) {
    return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
}
struct GpuMesh { std::shared_ptr<ThinInstancePoolData> thin_pool; };
bool compute_thin_pool_local_bounding_sphere(const GpuMesh&, const std::array<float, 4>&, std::array<float, 4>&) {
    return false;
}
inline namespace sdl_scene {
${cppFunction(scene, "inline bool compute_local_bounding_sphere(")}
${cppFunction(cull, "struct ThinCullParams {")};
${cppFunction(cull, "inline std::optional<ThinCullParams> thin_cull_params(")}
}
${cppFunction(sort, "struct OpaqueWorldBounds {")};
${cppFunction(sort, "std::uint16_t compute_opaque_depth_bucket(")}
int main() {
    Engine engine;
    const Scene scene;
    ModelGeometry geometry;
    geometry.vertices.resize(2);
    geometry.bounds_min = {${positions.slice(0, 3).join(", ")}};
    geometry.bounds_max = {${positions.slice(3).join(", ")}};
    engine.geometries.push_back(geometry);
    MeshRecord mesh;
    mesh.geometry = 0;
    mesh.has_bounds = true;
    mesh.bounds_min_override = Vec3{${assigned.boundMin.join(", ")}};
    mesh.bounds_max_override = Vec3{${assigned.boundMax.join(", ")}};
    ThinInstancePoolData pool;
    pool.cull_bounds_pad = 2.5;
    const auto params = thin_cull_params(scene, engine, mesh, pool, {}, 3u);
    print(params.value().local_sphere);
    print(std::array{params->bounds_pad, static_cast<float>(params->count)});
    OpaqueWorldBounds bounds;
    (void)compute_opaque_depth_bucket(scene, engine, mesh, GpuMesh{}, nullptr, &bounds);
    print(std::array{bounds.cx, bounds.cy, bounds.cz, bounds.radius});
    mesh.geometry = 7;
    mesh.has_bounds = false;
    mesh.bounds_max_override = {};
    std::printf("%d\\n", thin_cull_params(scene, engine, mesh, pool, {}, 3u).has_value());
}
`,
        );
        assert.deepEqual(rows(output), [culled, [2.5, 3], sorted, [0]]);
    },
);
