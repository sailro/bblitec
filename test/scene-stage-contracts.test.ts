import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
    sceneBackendSource,
    writePinnedDepthState,
} from "./native-fixture.js";

test("scene attachments preserve MSAA and sprite contexts retain target, load and stage order", (t) => {
    const tools = optionalNativeFixtureTools(),
        dawnInclude = resolve("artifacts/tools/dawn/include");
    if (!tools || !existsSync(join(dawnInclude, "webgpu/webgpu.h"))) {
        t.skip("Native compiler and GPU headers are required.");
        return;
    }
    const output = resolve("artifacts/scene-stage-contracts");
    writePinnedDepthState(output);
    const sdlShared = readFileSync("native/src/pal_sdl_gpu_shared.hpp", "utf8");
    writeFileSync(
        join(output, "sdl-page-viewport.hpp"),
        [
            cppFunction(sdlShared, "inline void set_pass_scissor("),
            cppFunction(sdlShared, "inline void set_pass_viewport("),
            cppFunction(
                sdlShared,
                "inline PageCanvas set_page_canvas_viewport(SDL_GPURenderPass* pass",
            ),
        ].join("\n"),
    );
    // The rule naming the tasks that draw a scene's renderables, and the
    // draws each backend makes of them, over the fixture's records.
    const renderables = readFileSync(
        "native/src/pal_scene_renderables.hpp",
        "utf8",
    );
    writeFileSync(
        join(output, "renderables.hpp"),
        [
            cppFunction(
                readFileSync("native/src/pal_gpu_pipeline.hpp", "utf8"),
                "inline bool is_ground_arm(",
            ),
            cppFunction(
                readFileSync("native/src/pal_scene_environments.hpp", "utf8"),
                "template <class Arm, class Draw>\nbool draw_backgrounds(",
            ),
            cppFunction(renderables, "inline bool has_updated_renderables("),
            cppFunction(
                renderables,
                "template <class State>\nbool has_pass_renderables(",
            ),
            cppFunction(renderables, "inline bool task_mirrors_scene("),
            cppRecord(
                renderables,
                "template <class Target> struct RenderablePass {",
            ),
            cppRecord(
                renderables,
                "template <class Target> struct MirroredRenderables {",
            ),
            ...(["Sdl", "Dawn"] as const).map((backend) => {
                const source = readFileSync(
                    `native/src/pal_${backend === "Sdl" ? "sdl_gpu" : "dawn"}_renderables.hpp`,
                    "utf8",
                );
                return [
                    `using ${backend}RenderablePass = RenderablePass<${backend}PassTarget>;`,
                    `using ${backend}MirroredRenderables = MirroredRenderables<${backend}PassTarget>;`,
                    cppFunction(
                        source,
                        `inline ${backend}PassTarget frame_pass_target(`,
                    ),
                    ...(backend === "Dawn"
                        ? [
                              cppFunction(
                                  source,
                                  "inline std::uint32_t billboard_pass_key(",
                              ),
                          ]
                        : []),
                    cppRecord(source, `class ${backend}RenderableDraws {`),
                ].join("\n");
            }),
        ].join("\n"),
    );
    for (const [backend, name] of [
        ["Sdl", "sdl"],
        ["Dawn", "dawn"],
    ] as const) {
        const encode = cppFunction(sceneBackendSource(name), "void encode(");
        // From the scene's renderables, which the stages draw.
        const stageStart = encode.lastIndexOf(
            `std::optional<${backend}RenderableDraws> renderables;`,
            encode.indexOf(
                "for (const upstream::RenderStage stage : render_plan.stages)",
            ),
        );
        const stageEnd = encode.indexOf(
            backend === "Sdl"
                ? "pass.end();"
                : "wgpuRenderPassEncoderEnd(pass);",
            stageStart,
        );
        assert.ok(stageStart >= 0 && stageEnd > stageStart);
        const stages = encode.slice(stageStart, stageEnd);
        const sprites = cppFunction(
            encode,
            "if (!engine.sprite_renderer_contexts().empty())",
        );
        writeFileSync(
            join(output, `${backend}Stages.hpp`),
            `void stages() {\n${stages}\n}\nvoid sprites() {\n${sprites}\n}`,
        );
        if (backend === "Sdl") {
            // From the external bindings' draw, before the opaque bucket.
            const meshStart = encode.lastIndexOf(
                "#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES",
                encode.indexOf("draw_opaque_bucket(draw_lists.opaque"),
            );
            // Through what draws over the transparent bucket.
            const closing = "draws.ground(into, pass)";
            const meshEnd =
                encode.indexOf("});", encode.indexOf(closing, meshStart)) + 3;
            const passStart = encode.indexOf("SdlRenderPass task_pass");
            const graphStart = encode.indexOf(
                "const auto after_opaque_fog =",
                passStart,
            );
            const graphEnd = encode.indexOf(
                "task_pass.end();",
                encode.indexOf("draw_scene(", graphStart),
            );
            // The lists the pass draws: the task's, or their opaque half.
            const listsStart = encode.lastIndexOf(
                "upstream::RenderDrawLists split_opaque_only{};",
                graphStart,
            );
            const listsEnd = encode.indexOf("}();", listsStart) + 4;
            assert.ok(
                meshStart >= 0 &&
                    meshEnd > meshStart &&
                    graphStart >= 0 &&
                    graphEnd > graphStart &&
                    listsStart >= 0 &&
                    listsEnd > listsStart &&
                    listsEnd < graphStart,
            );
            writeFileSync(
                join(output, `${backend}GraphStages.hpp`),
                `void graph_mesh_stages(const upstream::RenderDrawLists& draw_lists, const std::optional<SdlMirroredRenderables>& mirrored, FixturePassBreaks* pass_breaks, std::optional<std::function<SDL_GPURenderPass*()>> resume_pass, const void* externals) {
                ${encode.slice(meshStart, meshEnd)}
            } void graph_stages() { ${encode.slice(listsStart, listsEnd)} ${encode.slice(graphStart, graphEnd)} }`,
            );
        } else {
            const graphStart = encode.indexOf(
                "std::optional<DawnRenderableDraws> renderables;",
            );
            const graphEnd = encode.indexOf(
                "wgpuRenderPassEncoderEnd(task_pass);",
                encode.indexOf("renderables->ground(task_pass);", graphStart),
            );
            assert.ok(graphStart >= 0 && graphEnd > graphStart);
            writeFileSync(
                join(output, `${backend}GraphStages.hpp`),
                // One iteration of the task loop: an opaque-only pass continues early.
                `void graph() { do { ${encode.slice(graphStart, graphEnd)} } while (false); }`,
            );
        }
        if (backend === "Sdl") {
            const start = encode.lastIndexOf(
                "SDL_GPUColorTargetInfo color_info{};",
                encode.indexOf("color_info.texture = multisampled"),
            );
            const end = encode.indexOf(
                "SDL_GPUDepthStencilTargetInfo depth_info{};",
                start,
            );
            // The scene's clear colour, resolved before the targets it clears.
            const clearStart = encode.lastIndexOf(
                "const Color4 clear_color = scene_pass_clear_color(scene);",
                start,
            );
            const clearEnd = encode.indexOf(
                "const SdlOptimizedClear scene_color_clear",
                clearStart,
            );
            assert.ok(
                start >= 0 &&
                    end > start &&
                    clearStart >= 0 &&
                    clearEnd > clearStart &&
                    clearEnd < start,
            );
            writeFileSync(
                join(output, "color-target.hpp"),
                `SDL_GPUColorTargetInfo color_target() {\n${encode.slice(clearStart, clearEnd)}\n${encode.slice(start, end)}\nreturn color_info;\n}`,
            );
        }
    }
    const executable = join(output, "check.exe");
    runNativeFixtureCompiler(tools, [
        "/DBBLITE_HAS_SPRITE_RENDERER=1",
        "/DBBLITE_HAS_BILLBOARDS=1",
        "/DBBLITE_PINNED_BACKGROUNDS=1",
        "/O2",
        "/DSDL_STATIC_LIB",
        `/Fo:${output}/`,
        `/Fe:${executable}`,
        "/I",
        "native/src",
        "/I",
        output,
        `/external:I${dawnInclude}`,
        "test/fixtures/scene-stage-contracts-check.cpp",
    ]);
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "");
});
