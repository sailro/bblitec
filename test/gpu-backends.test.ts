import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import { compileIrSource } from "../src/ir/compile.js";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerEffectTaskScissor } from "../src/lowering/effect-lowerer.js";
import { lowerScreenshotReadback } from "../src/lowering/screenshot-readback-lowerer.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    cppFunction,
    cppRecord,
    writeFixtureHeaders,
} from "./native-fixture.js";
import {
    runGpuBackendFixture,
    type GpuBackendFixture,
} from "./webgpu-subset-fixture.js";

/** Both backends' own functions on a device, against what the pin does with the same input. */

type Backend = "dawn" | "sdl";
const BACKENDS = ["dawn", "sdl"] as const;

/** Declarations of a PAL source, taken by their first line. */
function lifted(
    file: string,
    ...signatures: readonly [string, ...string[]]
): string {
    const source = readFileSync(join("native/src", file), "utf8");
    return signatures
        .map((signature) =>
            /^(?:struct|class) /.test(signature)
                ? cppRecord(source, signature)
                : cppFunction(source, signature),
        )
        .join("\n");
}

/** Runs a backend's fixture over its headers: the lines before its `<backend> ok`. */
function backendLines(
    sources: Readonly<Record<Backend, string>>,
    backend: Backend,
    headers: Readonly<Record<string, string>>,
    fixture: Partial<GpuBackendFixture> = {},
): string[] | undefined {
    const source = resolve("test/fixtures", sources[backend]);
    const output = writeFixtureHeaders(
        sources[backend].replace(/\.cpp$/, ""),
        headers,
    );
    const printed = runGpuBackendFixture(backend, {
        ...fixture,
        output,
        includes: [dirname(source), output],
        sources: [source],
    });
    if (printed === undefined) return undefined;
    const lines = printed.trim().split(/\r?\n/);
    assert.equal(lines.pop(), `${backend} ok`);
    return lines;
}

interface Scissor {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

const TARGET = { width: 10, height: 7 };

/** Run-time rectangles inside the target, at pixel edges, past it, and empty. */
const SCISSORS: readonly (Scissor | null)[] = [
    null,
    { x: 0, y: 0, width: 0.5, height: 0.5 },
    { x: 0.25, y: 0.5, width: 0.5, height: 0.25 },
    { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
    { x: 1 / 3, y: 1 / 7, width: 1 / 3, height: 2 / 7 },
    { x: -0.5, y: -0.25, width: 2, height: 1.5 },
    { x: 0.75, y: -0.5, width: 0.5, height: 1 },
    { x: 0.5, y: 0.5, width: 1e-9, height: 1e-9 },
    { x: 0.2, y: 0.2, width: 0, height: 0.5 },
];

/** The pixels the pin's own execute draws under each scissor, as the fixture prints them. */
async function pinnedScissors(): Promise<string[]> {
    const { createEffectWrapper, createEffectRenderTask } =
        await importPinnedModule<{
            createEffectWrapper(
                this: void,
                engine: object,
                options: object,
            ): object;
            createEffectRenderTask(
                this: void,
                config: object,
                engine: object,
            ): {
                scissor?: Scissor | null;
                record(): void;
                execute(): number;
            };
        }>("effect/effect-renderer.js");
    const whole = [0, 0, TARGET.width, TARGET.height];
    let drawn = whole;
    const engine = {
        _device: {
            createShaderModule: () => ({}),
            createBindGroupLayout: () => ({}),
            createPipelineLayout: () => ({}),
            createRenderPipeline: () => ({}),
        },
        _currentEncoder: {
            beginRenderPass: () => ({
                setScissorRect: (...rectangle: number[]) => {
                    drawn = rectangle;
                },
                setPipeline() {},
                setBindGroup() {},
                draw() {},
                end() {},
            }),
        },
    };
    const task = createEffectRenderTask(
        {
            name: "scissor",
            effect: createEffectWrapper(engine, {
                name: "scissor",
                fragmentWGSL: "",
                bindings: [],
            }),
            target: {
                _descriptor: { format: "rgba8unorm", samples: 1 },
                _eager: true,
                _width: TARGET.width,
                _height: TARGET.height,
            },
        },
        engine,
    );
    task.record();
    return SCISSORS.map((scissor, index) => {
        drawn = whole;
        task.scissor = scissor;
        if (task.execute() === 0) drawn = [0, 0, 0, 0];
        const [x, y, width, height] = drawn as [number, number, number, number];
        const rows = Array.from({ length: TARGET.height }, (_, row) =>
            Array.from({ length: TARGET.width }, (_, column) =>
                column >= x &&
                column < x + width &&
                row >= y &&
                row < y + height
                    ? "d"
                    : "c",
            ).join(""),
        );
        return `case ${index} ${rows.join("/")}`;
    });
}

/** Compiles the scissor fixture's stages where its SDL_GPU host loads them. */
function scissorStages(directory: string, dxc: string): string[] {
    const stages = {
        vertex: [
            "vs_6_0",
            "float4 main(uint id : SV_VertexID) : SV_Position { float2 corner = float2((id << 1) & 2, id & 2); return float4(corner * 2 - 1, 0, 1); }",
        ],
        fragment: [
            "ps_6_0",
            "float4 main() : SV_Target0 { return float4(1, 0, 0, 1); }",
        ],
    } as const;
    return Object.entries(stages).map(([stage, [profile, source]]) => {
        const compiled = join(directory, `${stage}.dxil`);
        const text = join(directory, `${stage}.hlsl`);
        writeFileSync(text, source);
        execFileSync(
            dxc,
            ["-T", profile, "-E", "main", "-WX", "-Fo", compiled, text],
            { stdio: "pipe" },
        );
        return compiled;
    });
}

for (const backend of BACKENDS)
    test(`${backend} rasterizes only an effect task's scissor and keeps its clear whole`, async (t) => {
        const expected = await pinnedScissors();
        // The bottom-left quarter is the bottom rows: the pin's rectangle is
        // normalized from the bottom, the backends' from the top.
        assert.equal(
            expected[1],
            "case 1 cccccccccc/cccccccccc/cccccccccc/dddddccccc/dddddccccc/dddddccccc/dddddccccc",
        );
        assert.match(expected.at(-1)!, /^case \d+ [c/]+$/);
        const { dxc } = discoverDevelopmentTools();
        if (backend === "sdl" && !dxc) return t.skip("DXC is unavailable.");
        const cases = SCISSORS.map((scissor) =>
            scissor
                ? `    {true, ${[scissor.x, scissor.y, scissor.width, scissor.height].join(", ")}},`
                : "    {},",
        );
        const lines = backendLines(
            {
                dawn: "effect-task-scissor/dawn.cpp",
                sdl: "effect-task-scissor/sdl.cpp",
            },
            backend,
            {
                "cases.hpp": `#pragma once
constexpr std::uint32_t target_width = ${TARGET.width};
constexpr std::uint32_t target_height = ${TARGET.height};
const effect_task_scissor::Case cases[] = {
${cases.join("\n")}
};
`,
                "lifted.hpp": `#pragma once
namespace bbl {
${lowerEffectTaskScissor(new LoweringContext())}
} // namespace bbl
namespace bbl::pal {
${lifted("pal_gpu_targets.hpp", "struct EffectTaskDraw {", "[[nodiscard]] inline EffectTaskDraw effect_task_draw(")}
${
    backend === "sdl"
        ? `${lifted("pal_sdl_gpu_shared.hpp", "inline void set_pass_scissor(SDL_GPURenderPass* pass,")}
${lifted("pal_sdl_gpu_effect.hpp", "inline void record_effect_task_pass(")}`
        : lifted(
              "pal_dawn_effect.hpp",
              "inline void record_dawn_effect_task_pass(",
          )
}
} // namespace bbl::pal
`,
            },
            {
                defines: ["/DBBLITE_EFFECT_TASK_SCISSOR=1"],
                args:
                    backend === "sdl"
                        ? scissorStages(
                              writeFixtureHeaders(
                                  "effect-task-scissor/stages",
                                  {},
                              ),
                              dxc!,
                          )
                        : [],
            },
        );
        if (!lines) return t.skip(`The ${backend} tools are unavailable.`);
        assert.deepEqual(lines, expected);
    });

const SHOT = { width: 70, height: 3 };

/** Texels in memory order, with alpha below 255 so the unpack's opaque alpha shows. */
const TEXELS = Uint8Array.from(
    { length: SHOT.width * SHOT.height * 4 },
    (_, index) =>
        index % 4 === 3 ? (index * 11) % 200 : (index * 7 + 13) % 256,
);

/**
 * The pin's service and finish over `TEXELS`: its format, the stride its copy
 * lands at and the hex of the image it resolves.
 */
async function pinnedShot(
    format: "rgba8unorm" | "bgra8unorm",
): Promise<string> {
    const { createCaptureService } = await importPinnedModule<{
        createCaptureService(
            this: void,
        ): (surface: object, encoder: object) => void;
    }>("engine/screenshot-readback.js");
    // The browser's `GPUMapMode`, which the pin's finish reads.
    (globalThis as { GPUMapMode?: { READ: number } }).GPUMapMode ??= {
        READ: 1,
    };
    let stride = 0;
    const buffer = {
        mapAsync: () => Promise.resolve(),
        getMappedRange: () => {
            const rows = new Uint8Array(stride * SHOT.height);
            for (let row = 0; row < SHOT.height; row++)
                rows.set(
                    TEXELS.subarray(
                        row * SHOT.width * 4,
                        (row + 1) * SHOT.width * 4,
                    ),
                    row * stride,
                );
            return rows.buffer;
        },
        unmap() {},
        destroy() {},
    };
    const { data } = await new Promise<{ data: Uint8ClampedArray }>(
        (resolveShot, reject) =>
            createCaptureService()(
                {
                    _captureQueue: [{ resolve: resolveShot, reject }],
                    _swapchainCopySrc: true,
                    scRT: {
                        _colorTexture: {},
                        _width: SHOT.width,
                        _height: SHOT.height,
                    },
                    engine: { _device: { createBuffer: () => buffer } },
                    format,
                },
                {
                    copyTextureToBuffer: (
                        _source: object,
                        destination: { bytesPerRow: number },
                    ) => {
                        stride = destination.bytesPerRow;
                    },
                },
            ),
    );
    return `${format} ${stride} ${Buffer.from(data).toString("hex")}`;
}

/** Each backend's copy of a texture into memory and its map. */
const SHOT_COPY = {
    sdl: () =>
        lifted(
            "pal_sdl_gpu_shared.hpp",
            "struct SdlTextureDownload {",
            "inline SdlTextureDownload record_sdl_texture_download(",
            "class SdlReadbackMap {",
        ),
    dawn: () =>
        lifted(
            "pal_dawn_shared.hpp",
            "inline void wait_for(WGPUInstance instance, WGPUFuture future) {",
            "class DawnReadbackMap {",
            "struct DawnSurfaceCapture {",
            "inline DawnSurfaceCapture record_dawn_texture_copy(",
        ),
} as const;

for (const backend of BACKENDS)
    test(`${backend} copies and maps an 8-bit presented image the pin's unpack reads`, async (t) => {
        const expected = [
            await pinnedShot("rgba8unorm"),
            await pinnedShot("bgra8unorm"),
        ];
        const lines = backendLines(
            { dawn: "screenshot/dawn.cpp", sdl: "screenshot/sdl.cpp" },
            backend,
            {
                "cases.hpp": `#pragma once
constexpr std::uint32_t width = ${SHOT.width};
constexpr std::uint32_t height = ${SHOT.height};
constexpr std::uint8_t texels[] = {${TEXELS.join(",")}};
`,
                "lifted.hpp": `#pragma once
${lowerScreenshotReadback(new LoweringContext()).source}
namespace bbl::pal {
${SHOT_COPY[backend]()}
} // namespace bbl::pal
`,
            },
            { defines: ["/DBBLITE_SCREENSHOT_CAPTURE=1"] },
        );
        if (!lines) return t.skip(`The ${backend} tools are unavailable.`);
        assert.deepEqual(lines, expected);
    });

for (const backend of BACKENDS)
    test(`${backend} answers a page's adapter requests from the device it selected`, (t) => {
        const fileName = resolve(
            "test/fixtures/window-programs/gpu-adapter.ts",
        );
        const output = writeFixtureHeaders(
            `gpu-adapter-device-check/${backend}`,
            {
                "program.hpp": compileIrSource(readFileSync(fileName, "utf8"), {
                    fileName,
                }).cpp,
            },
        );
        const printed = runGpuBackendFixture(backend, {
            output,
            includes: [output],
            defines: [
                "/DBBLITE_WORKERS=1",
                "/DBBLITE_HAS_UI=1",
                `/DADAPTER_${backend.toUpperCase()}=1`,
            ],
            sources: ["test/fixtures/gpu-adapter-device-check.cpp"],
        });
        if (printed === undefined)
            return t.skip(`The ${backend} tools are unavailable.`);
        assert.equal(printed, "");
    });
