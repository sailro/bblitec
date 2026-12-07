import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
    sharedGpuSource,
} from "./native-fixture.js";

test("standalone renderers synchronize live contexts, batch uploads and capture frame targets", (t) => {
    const tools = optionalNativeFixtureTools();
    const dawnInclude = resolve("artifacts/tools/dawn/include");
    if (!tools || !existsSync(join(dawnInclude, "webgpu/webgpu.h"))) {
        t.skip(
            "A native fixture compiler and the pinned GPU headers are required.",
        );
        return;
    }
    const directory = resolve("artifacts/test-standalone-capture");
    mkdirSync(directory, { recursive: true });
    const shared = sharedGpuSource();
    const sharedSprite = readFileSync("native/src/pal_gpu_sprite.hpp", "utf8");
    writeFileSync(
        join(directory, "capture-options.hpp"),
        [
            cppFunction(shared, "inline long benchmark_warmup_frames("),
            cppRecord(shared, "struct FrameOptions {"),
            cppRecord(shared, "class CaptureGate {"),
            cppFunction(
                shared,
                "void refuse_disposed_sprite_render_texture_in_use(",
            ),
            ...[
                "inline bool sprite_passes_match_registered(",
                "inline std::size_t sprite_pass_target_run_end(",
            ].map(
                (signature) =>
                    "template <typename SpritePassList>\n" +
                    cppFunction(shared, signature),
            ),
            "void begin_sprite_renderer_update(Engine&, SpriteRendererHandle, double);",
            ...(
                [
                    [
                        "template <class Resize, class HasTexture, class ReleaseTexture, class CreateTexture>",
                        "inline void sync_standalone_sprite_render_textures(",
                    ],
                    [
                        "template <class Passes, class ReleasePass, class CreatePass>",
                        "inline void sync_standalone_sprite_renderer_passes(",
                    ],
                    [
                        "template <class Passes, class SyncAndUpload>",
                        "inline void synchronize_standalone_sprite_passes(",
                    ],
                    [
                        "template <class Passes, class RecordRun>",
                        "inline void for_each_standalone_sprite_target_run(",
                    ],
                ] as const
            ).map(
                ([header, signature]) =>
                    `${header}\n${cppFunction(sharedSprite, signature)}`,
            ),
        ].join("\n"),
    );
    writeFileSync(
        join(directory, "frame-session.hpp"),
        cppFunction(
            readFileSync("native/src/pal_frame_session.hpp", "utf8"),
            "[[nodiscard]] bool screenshot_due() const",
        ),
    );
    const sdlShared = readFileSync("native/src/pal_sdl_gpu_shared.hpp", "utf8");
    writeFileSync(
        join(directory, "buffer-batch.hpp"),
        [
            cppRecord(
                sdlShared,
                "class GpuBufferUploadBatch : public SdlGpuWriteDevice {",
            ),
            cppRecord(
                sdlShared,
                "class SdlStagedStorageWrites final : public SdlStagedWrites {",
            ),
            cppRecord(
                readFileSync(
                    "native/src/pal_sdl_gpu_storage_buffer.hpp",
                    "utf8",
                ),
                "struct SdlStorageBuffer final : StorageBufferAllocation {",
            ),
        ].join("\n"),
    );
    writeFileSync(
        join(directory, "texture-copy.hpp"),
        [
            cppRecord(
                sdlShared,
                "struct SdlCopyTextureDestination final : GpuObject {",
            ),
            cppFunction(sdlShared, "inline void set_pass_scissor("),
            cppFunction(sdlShared, "inline void set_pass_viewport("),
            cppFunction(
                sdlShared,
                "inline PageCanvas set_page_canvas_viewport(SDL_GPURenderPass* pass",
            ),
        ].join("\n"),
    );
    const dawnShared = readFileSync("native/src/pal_dawn_shared.hpp", "utf8");
    writeFileSync(
        join(directory, "dawn-acquire.hpp"),
        cppFunction(dawnShared, "inline bool acquire_dawn_surface_texture"),
    );
    const presentStart = dawnShared.indexOf(
        "template <class Presentation, class Offscreen, class AfterSubmit>",
    );
    const presentEnd = dawnShared.lastIndexOf("} // namespace bbl::pal");
    assert.ok(presentStart >= 0 && presentEnd > presentStart);
    writeFileSync(
        join(directory, "dawn-present.hpp"),
        dawnShared.slice(presentStart, presentEnd),
    );
    // The window arms of the presentation every standalone renderer shares.
    const presentation = (
        backend: "sdl_gpu" | "dawn",
        signatures: string[],
    ) => {
        const source = readFileSync(
            `native/src/pal_${backend}_presentation.hpp`,
            "utf8",
        );
        return signatures
            .map((signature) => cppFunction(source, signature))
            .join("\n");
    };
    writeFileSync(
        join(directory, "presentation.hpp"),
        "struct SdlFramePresentation {\n" +
            presentation("sdl_gpu", ["bool acquire(", "bool submit("]) +
            "\n};\nstruct DawnFramePresentation {\n" +
            presentation("dawn", ["bool acquire(", "void present("]) +
            "\n};\n",
    );
    for (const [name, file, signatures] of [
        [
            "SdlEffect",
            "pal_sdl_gpu_effect.cpp",
            [
                "bool acquire()",
                "void synchronize()",
                "void encode()",
                "void present()",
            ],
        ],
        [
            "SdlSprite",
            "pal_sdl_gpu_sprite.cpp",
            [
                "void sync_render_textures()",
                "void sync_renderer_passes()",
                "void synchronize()",
                "bool acquire()",
                "void encode()",
                "void present()",
            ],
        ],
        [
            "DawnEffect",
            "pal_dawn_effect.cpp",
            ["bool acquire()", "void encode()", "void present()"],
        ],
        [
            "DawnSprite",
            "pal_dawn_sprite.cpp",
            [
                "void sync_render_textures()",
                "void sync_renderer_passes()",
                "bool acquire()",
                "void encode()",
                "void present()",
            ],
        ],
    ] as const) {
        const source = readFileSync(`native/src/${file}`, "utf8");
        const backend = name.startsWith("Sdl") ? "Sdl" : "Dawn";
        writeFileSync(
            join(directory, `${name}.hpp`),
            `struct ${name} : ${backend}Context {\n` +
                signatures
                    .map((signature) => cppFunction(source, signature))
                    .join("\n") +
                "\n};\n",
        );
    }
    const executable = join(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        "/DBBLITE_HAS_TEXT_RENDERER=0",
        "/DBBLITE_HAS_UI=0",
        "/DBBLITE_HAS_SPRITE_RENDERER=1",
        "/DSDL_STATIC_LIB",
        "/I",
        "native/src",
        "/I",
        directory,
        "/I",
        dawnInclude,
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        "test/fixtures/standalone-capture-check.cpp",
    ]);
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "");
});
