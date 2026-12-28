import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
    copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import test from "node:test";
import {
    featureSources,
    optionalSceneSources,
    reachedRuntimeSources,
    featureOrder,
} from "../src/compiler/output-projection.js";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import { lowerSceneBeforeRenderDispatch } from "../src/lowering/camera-control-attachment.js";
import { LoweringContext } from "../src/lowering/context.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    sceneBackendSource,
    sharedGpuSource,
} from "./native-fixture.js";
import type { Feature } from "../src/compiler/types.js";
import { cmakePath, runCmakeScript } from "./cmake-script.js";

const tools = discoverDevelopmentTools();
const featureTus = [
    ...new Set(
        [
            ...Object.values(featureSources).flat(),
            ...optionalSceneSources.map(({ source }) => source),
        ].filter(
            (source) =>
                source.startsWith("src/pal_sdl_gpu") && source.endsWith(".cpp"),
        ),
    ),
];
const dawnTwin = (source: string): string =>
    source.replace("src/pal_sdl_gpu", "src/pal_dawn");

test("every reached GPU translation unit has both backend implementations", () => {
    assert.ok(featureTus.length > 0);
    for (const source of featureTus) {
        for (const path of [source, dawnTwin(source)])
            assert.ok(existsSync(join("native", path)), path);
    }
    assert.match(
        readFileSync("native/CMakeLists.txt", "utf8"),
        /include\("\$\{CMAKE_CURRENT_LIST_DIR\}\/backend-sources\.cmake"\)/,
    );
});

test(
    "backend selection needs only the selected renderer's files",
    { skip: !tools.cmake },
    (t) => {
        assert.ok(tools.cmake);
        const root = mkdtempSync(join(tmpdir(), "bblite-backend-selection-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const script = join(root, "select.cmake");
        writeFileSync(
            script,
            [
                "cmake_minimum_required(VERSION 3.24)",
                'set(BBLITE_NATIVE_ROOT "$ENV{BBLITE_TEST_NATIVE}")',
                'set(BBLITE_RUNTIME_SOURCES "$ENV{BBLITE_TEST_SOURCES}")',
                'set(BBLITE_BACKEND_SDL_GPU "$ENV{BBLITE_TEST_SDL}")',
                'set(BBLITE_BACKEND_DAWN "$ENV{BBLITE_TEST_DAWN}")',
                'include("$ENV{BBLITE_TEST_SELECTOR}")',
                'file(WRITE "$ENV{BBLITE_TEST_OUTPUT}" "${BBLITE_RUNTIME_SOURCES}\n${BBLITE_DAWN_SOURCES}")',
            ].join("\n"),
        );
        for (const backend of ["sdl", "dawn", "both"] as const) {
            const native = join(root, backend).replaceAll("\\", "/");
            mkdirSync(join(native, "src"), { recursive: true });
            const useSdl = backend !== "dawn";
            const useDawn = backend !== "sdl";
            for (const source of featureTus) {
                if (useSdl) writeFileSync(join(native, source), "");
                if (useDawn) writeFileSync(join(native, dawnTwin(source)), "");
            }
            const absolute = (source: string): string => native + "/" + source;
            const shared = [
                "src/pal_gpu_frame.cpp",
                "src/pal_gpu_images.cpp",
                "src/pal_gpu_shared.cpp",
                "src/pal_image.cpp",
            ].map(absolute);
            for (const paths of [
                [],
                ...featureTus.map((source) => [source]),
                featureTus,
            ]) {
                const output = join(native, "selection.txt");
                const result: SpawnSyncReturns<string> = spawnSync(
                    tools.cmake,
                    ["-P", script],
                    {
                        encoding: "utf8",
                        env: {
                            ...process.env,
                            BBLITE_TEST_NATIVE: native,
                            BBLITE_TEST_SOURCES: ["src/pal.cpp", ...paths]
                                .map(absolute)
                                .join(";"),
                            BBLITE_TEST_SDL: useSdl ? "ON" : "OFF",
                            BBLITE_TEST_DAWN: useDawn ? "ON" : "OFF",
                            BBLITE_TEST_SELECTOR: resolve(
                                "native/backend-sources.cmake",
                            ),
                            BBLITE_TEST_OUTPUT: output,
                        },
                    },
                );
                const context = backend + ": " + paths.join(", ");
                assert.equal(
                    result.status,
                    0,
                    context + "\n" + result.stdout + result.stderr,
                );
                const selected = readFileSync(output, "utf8")
                    .split(/\r?\n/)
                    .map((line) => (line ? line.split(";") : []));
                assert.deepEqual(
                    selected,
                    [
                        [
                            absolute("src/pal.cpp"),
                            ...(useSdl ? paths.map(absolute) : []),
                            ...(paths.length ? shared : []),
                        ],
                        useDawn ? paths.map(dawnTwin).map(absolute) : [],
                    ],
                    context,
                );
            }
        }
    },
);

test("the SDL scene driver releases run resources before its device", () => {
    const source = sceneBackendSource("sdl");
    const driver = source.slice(source.indexOf("class SdlSceneRun {"));
    const state = driver.slice(
        driver.indexOf("struct State : FrameSession"),
        driver.indexOf("} data_;"),
    );
    assert.ok(
        state.indexOf("Resources resources;") <
            state.indexOf("std::optional<PickHookGuard>"),
    );
    assert.ok(
        state.indexOf("Resources resources;") <
            state.indexOf("std::optional<GpuBufferUploadBatch>"),
    );
    const destructor = driver.slice(
        driver.indexOf("~Resources()"),
        driver.indexOf("struct State : FrameSession"),
    );
    assert.equal(destructor.match(/release\(state\);/g)?.length, 1);
    assert.ok(
        destructor.indexOf("destroy_ui_rml_runtime") <
            destructor.indexOf("release(state);"),
    );
    assert.ok(
        destructor.indexOf("release_scene_sprite_pass") <
            destructor.indexOf("release(state);"),
    );
    assert.ok(
        driver.indexOf("} data_;") <
            driver.indexOf("std::optional<Frame> frame_;"),
    );
});

test("the run end finishes only its engine's audio session", () => {
    const text = readFileSync("native/src/pal_sdl.cpp", "utf8");
    const guard = text.indexOf("~AudioRunEnd()");
    assert.ok(guard >= 0, "run_engine has no audio run-end guard");
    assert.match(
        text.slice(guard),
        /if \(engine\.audio_session\)\s+engine\.audio_session->finish\(\);/,
    );
    assert.doesNotMatch(text, /audio_close_all_contexts/);
});

test("scene replacement restarts both backends without retaining a dead root", () => {
    const runtime = readFileSync("native/include/bblite/runtime.hpp", "utf8");
    const dispatch = readFileSync("native/src/pal_sdl.cpp", "utf8");
    const backends = [sceneBackendSource("sdl"), sceneBackendSource("dawn")];
    assert.match(runtime, /bool renderer_restart_requested = false;/);
    // The run ends only without a restart, unloading the page first.
    assert.match(
        dispatch,
        /if \(!engine\.renderer_restart_requested\) \{[^}]*dispatch_page_lifecycle\([\s\S]*?co_return 0;/,
    );
    for (const backend of backends) {
        assert.match(
            backend,
            /const std::vector<std::shared_ptr<Scene>> active_registered_scenes =\s*composited_scenes\(engine\);/,
        );
        assert.match(
            backend,
            /request_renderer_restart_if_scene_set_changed\(\s*engine, active_registered_scenes\)/,
        );
    }
    const shared = sharedGpuSource();
    assert.match(
        cppFunction(
            shared,
            "bool request_renderer_restart_if_scene_set_changed(",
        ),
        /engine\.renderer_restart_requested =\s*composited_root\(engine\) != nullptr \|\| engine\.offscreen_run != nullptr;/,
    );
});

test("diagnostic input resumes across renderer restarts", () => {
    const runtime = readFileSync("native/include/bblite/runtime.hpp", "utf8");
    const replay = readFileSync("native/src/pal_platform_events.hpp", "utf8");
    assert.match(runtime, /std::size_t input_replay_next_frame = 0;/);
    assert.match(runtime, /unsigned int input_replay_mouse_buttons = 0u;/);
    assert.match(
        replay,
        /const std::size_t index = engine\.input_replay_next_frame;/,
    );
    assert.match(replay, /\+\+engine\.input_replay_next_frame;/);
    assert.match(replay, /frame == last_frame_/);
    assert.match(
        replay,
        /unsigned int& held = engine\.input_replay_mouse_buttons;/,
    );
});

test("frame dispatch survives a callback disposing its own scene", () => {
    const shared = sharedGpuSource();
    const advance = cppFunction(
        shared,
        "double advance_frame(Engine& engine, Scene& scene,",
    );
    assert.match(advance, /update_scene\(scene, scene_delta_ms\);/);
    // The scenes after the root come from a snapshot taken after its callbacks.
    assert.match(
        advance,
        /update_scene\(scene, scene_delta_ms\);[\s\S]*const auto registered_scenes = engine\.scenes\(\);\s*for \(const std::shared_ptr<Scene>& registered : registered_scenes\)[\s\S]*update_scene\(\*registered, scene_callback_delta\(\*registered, delta_ms\)\);/,
    );
    assert.match(
        cppFunction(shared, "void update_scene("),
        /run_scene_before_render\(scene, delta_ms\);/,
    );
    const context = new LoweringContext();
    assert.match(
        cppFunction(
            new SceneLowerer(context).lowerCore().source,
            "void dispose_scene(",
        ),
        /scene\.before_render\.clear\(\);/,
    );
    assert.match(
        lowerSceneBeforeRenderDispatch(context),
        /index < scene\.before_render\.size\(\); \+\+index\) \{\s*const auto callback = scene\.before_render\[index\];\s*callback\(delta_ms\);/,
    );
});

const dispatchTools = optionalNativeFixtureTools(false);
test(
    "live scene dispatch retains its active closure when disposal clears callbacks",
    { skip: !dispatchTools },
    () => {
        runGeneratedProgram(
            dispatchTools!,
            "live-scene-dispatch-disposal",
            `#include <bblite/js_callback.hpp>
#include <bblite/snapshot_list.hpp>
#include <cassert>
#include <memory>
namespace bbl {
struct Scene { SnapshotList<js::Callback<void(double)>> before_render; };
${lowerSceneBeforeRenderDispatch(new LoweringContext())}
}
int main() {
    bbl::Scene scene;
    int calls = 0;
    auto capture = std::make_shared<int>(42);
    const std::weak_ptr<int> lifetime = capture;
    scene.before_render.push_back([&, capture](double delta_ms) {
        ++calls;
        assert(delta_ms == 16.7);
        scene.before_render.clear();
        assert(!lifetime.expired());
        assert(*capture == 42);
    });
    scene.before_render.push_back([&](double) { calls += 100; });
    capture.reset();
    bbl::run_scene_before_render(scene, 16.7);
    assert(calls == 1);
    assert(scene.before_render.empty());
    assert(lifetime.expired());
    bbl::run_scene_before_render(scene, 16.7);
    assert(calls == 1);
}`,
        );
    },
);

test("creating a camera during UI dispatch cannot invalidate the active camera", () => {
    const runtime = readFileSync("native/include/bblite/runtime.hpp", "utf8");
    assert.match(runtime, /std::deque<CameraRecord> cameras;/);
    assert.doesNotMatch(runtime, /std::vector<CameraRecord> cameras;/);
});

test("auxiliary surface scenes render in independent panes", () => {
    const runtime = readFileSync("native/include/bblite/runtime.hpp", "utf8");
    const shared = sharedGpuSource();
    assert.match(runtime, /std::optional<UiElementRef> surface_canvas;/);
    assert.match(shared, /scene_surface_pane\(/);
    assert.match(shared, /scene_surface_extent\(/);
    assert.match(shared, /scene_camera_viewport\(/);
    // Both backends settle the primary projection in the one shared
    // synchronization.
    assert.match(
        readFileSync("native/src/pal_scene_synchronize.hpp", "utf8"),
        /scene_surface_extent\(\s*engine, scene, sync\.width, sync\.height\)/,
        "the scene synchronization builds the primary projection at the full target aspect",
    );
    for (const file of ["sdl", "dawn"] as const) {
        const backend = sceneBackendSource(file);
        assert.match(
            backend,
            /scene_surface_extent\(\s*engine, (?:graph_scene|overlay), width, height\)/,
            `${file} builds each later scene's projection at the full target aspect`,
        );
        assert.match(
            backend,
            /scene_camera_viewport\(\s*engine, scene, camera/,
            `${file} does not compose the scene surface into its viewport`,
        );
    }
});

test("Dawn caches thin-pick bindings and invalidates them with their buffers", () => {
    const dawn = sceneBackendSource("dawn");
    assert.match(
        dawn,
        /mesh\.thin_pick_uniform_buffer == state\.pick_mesh_buffer/,
    );
    assert.match(dawn, /mesh\.thin_pick_instances == mesh\.instances/);
    assert.match(dawn, /mesh\.thin_pick_bound_size == bound_size/);
    assert.match(
        dawn,
        /state\.release_thin_pick_groups\(\);[\s\S]{0,300}wgpuBufferRelease\(state\.pick_mesh_buffer\)/,
    );
    assert.match(
        dawn,
        /if \(row\.instances != matrix->buffer\) \{[\s\S]{0,100}row\.release_thin_pick_group\(\);[\s\S]{0,100}if \(row\.instances && !row\.instance_owner\)\s*wgpuBufferRelease\(row\.instances\);\s*row\.instances = matrix->buffer;/,
    );
    const releaseMesh = dawn.slice(
        dawn.indexOf("void release_gpu_resources(DawnMeshResources&"),
    );
    assert.match(
        releaseMesh.slice(0, 1000),
        /mesh\.release_thin_pick_group\(\)/,
    );
    assert.doesNotMatch(dawn, /std::vector<WGPUBindGroup> thin_pick_groups/);
});

test("Dawn completes canvas readback before post-copy UI", () => {
    const dawn = sceneBackendSource("dawn");
    const capture = dawn.indexOf("const bool capture_frame");
    const copy = dawn.indexOf("begin_dawn_surface_capture(", capture);
    const firstSubmit = dawn.indexOf(
        "submit_dawn_command(state.queue, command);",
        copy,
    );
    const map = dawn.indexOf("finish_dawn_surface_capture(", firstSubmit);
    const deferredUi = dawn.indexOf("if (ui_after_capture_copy)", map);
    assert.ok(capture >= 0 && copy > capture);
    assert.ok(firstSubmit > copy && map > firstSubmit);
    assert.equal(
        dawn.slice(copy, firstSubmit).includes("render_sprite_ui_dawn_frame("),
        false,
    );
    assert.ok(deferredUi > map);

    const shared = readFileSync("native/src/pal_dawn_shared.hpp", "utf8");
    assert.match(shared, /maximum_wait_nanoseconds/);
    assert.doesNotMatch(
        shared.slice(
            shared.indexOf("inline void wait_for"),
            shared.indexOf("struct DawnDevice"),
        ),
        /UINT64_MAX/,
    );
});

/** Every GPU unit's basename, as features.cmake names it. */
function canonicalSdlGpuUnits(): string[] {
    return reachedRuntimeSources(featureOrder)
        .flatMap(
            (source) =>
                /^src\/(pal_sdl_gpu[a-z0-9_]*\.cpp)$/.exec(source)?.[1] ?? [],
        )
        .sort();
}

function populateBackendStubs(
    srcDir: string,
    backends: readonly ("sdl" | "dawn")[],
): void {
    for (const file of canonicalSdlGpuUnits()) {
        if (backends.includes("sdl")) writeFileSync(join(srcDir, file), "");
        if (backends.includes("dawn"))
            writeFileSync(
                join(srcDir, file.replace("pal_sdl_gpu", "pal_dawn")),
                "",
            );
    }
}

test(
    "backend-sources.cmake selects the reached units of exactly the requested backends",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-source-selection-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const probe = (
            backend: "SDL_GPU" | "DAWN" | "BOTH",
            runtimeSources: string[],
            createBackendFiles: ("sdl" | "dawn")[],
        ): {
            runtime: string[];
            sdl: string[];
            dawn: string[];
        } => {
            const caseDir = mkdtempSync(join(root, "case-"));
            const srcDir = join(caseDir, "src");
            mkdirSync(srcDir, { recursive: true });
            populateBackendStubs(srcDir, createBackendFiles);
            const outFile = join(caseDir, "out.txt");
            const script = join(caseDir, "run.cmake");
            const quotes = (items: string[]): string =>
                items.map((item) => `"${cmakePath(item)}"`).join(" ");
            writeFileSync(
                script,
                [
                    `set(BBLITE_NATIVE_ROOT "${cmakePath(caseDir)}")`,
                    `set(BBLITE_BACKEND_SDL_GPU ${backend === "SDL_GPU" || backend === "BOTH" ? "ON" : "OFF"})`,
                    `set(BBLITE_BACKEND_DAWN ${backend === "DAWN" || backend === "BOTH" ? "ON" : "OFF"})`,
                    `set(BBLITE_RUNTIME_SOURCES ${quotes(runtimeSources.map((s) => join(srcDir, s)))})`,
                    `include("${cmakePath(resolve("native/backend-sources.cmake"))}")`,
                    `file(WRITE "${cmakePath(outFile)}" "RUNTIME=\${BBLITE_RUNTIME_SOURCES}\\nSDL=\${BBLITE_SDL_GPU_SOURCES}\\nDAWN=\${BBLITE_DAWN_SOURCES}\\n")`,
                ].join("\n") + "\n",
            );
            runCmakeScript(script);
            const lines = Object.fromEntries(
                readFileSync(outFile, "utf8")
                    .trim()
                    .split(/\r?\n/)
                    .map((line) => {
                        const eq = line.indexOf("=");
                        const key = line.slice(0, eq);
                        const val = line.slice(eq + 1);
                        return [
                            key,
                            val
                                ? val
                                      .split(";")
                                      .map((p) => p.split("/").pop()!)
                                      .sort()
                                : [],
                        ];
                    }),
            );
            return {
                runtime: lines.RUNTIME ?? [],
                sdl: lines.SDL ?? [],
                dawn: lines.DAWN ?? [],
            };
        };

        const units = (features: readonly Feature[]): string[] =>
            reachedRuntimeSources(features).map((source) => basename(source));
        // A program that renders no scene compiles no scene unit.
        assert.deepEqual(units(["shadow:pcf", "picking:gpu"]), []);

        // Core scene under SDL_GPU with Dawn files completely absent: only the 5 core scene units.
        const coreSdl = probe("SDL_GPU", units(["renderer:scene"]), ["sdl"]);
        assert.deepEqual(coreSdl.sdl, [
            "pal_sdl_gpu.cpp",
            "pal_sdl_gpu_scene_meshes.cpp",
            "pal_sdl_gpu_scene_targets.cpp",
            "pal_sdl_gpu_scene_textures.cpp",
            "pal_sdl_gpu_scene_variants.cpp",
        ]);
        assert.deepEqual(coreSdl.dawn, []);

        // Each optional stage toggles independently, and BOTH pairs with Dawn twins.
        const withOptional = probe(
            "BOTH",
            units([
                "renderer:scene",
                "shadow:pcf",
                "renderer:post-process",
                "renderer:ssao",
                "picking:gpu",
            ]),
            ["sdl", "dawn"],
        );
        for (const suffix of ["shadows", "post_process", "ssao", "picking"]) {
            assert.ok(
                withOptional.sdl.includes(`pal_sdl_gpu_scene_${suffix}.cpp`),
                `missing SDL ${suffix}`,
            );
            assert.ok(
                withOptional.dawn.includes(`pal_dawn_scene_${suffix}.cpp`),
                `missing Dawn ${suffix}`,
            );
        }

        // DAWN-only with SDL files completely absent across all GPU renderer families.
        const allFamilies = canonicalSdlGpuUnits().filter(
            (file) => !file.startsWith("pal_sdl_gpu_scene_"),
        );
        const dawnOnly = probe("DAWN", allFamilies, ["dawn"]);
        assert.deepEqual(dawnOnly.sdl, []);
        for (const file of allFamilies) {
            assert.ok(
                dawnOnly.dawn.includes(file.replace("pal_sdl_gpu", "pal_dawn")),
                `missing Dawn twin for ${file}`,
            );
        }
        assert.ok(dawnOnly.runtime.includes("pal_gpu_shared.cpp"));

        // Non-GPU scene even under BOTH leaves BBLITE_DAWN_SOURCES empty.
        const nonGpu = probe("BOTH", ["pal.cpp"], ["sdl", "dawn"]);
        assert.deepEqual(nonGpu.sdl, []);
        assert.deepEqual(nonGpu.dawn, []);
    },
);

test(
    "each renderer family builds on one backend, with the image unit and the json package only where reached",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-backend-matrix-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));

        const runMatrixCase = (options: {
            backend: "SDL_GPU" | "DAWN";
            features: readonly Feature[];
            imageCodecs?: readonly string[];
            visualCapture?: boolean;
            presentBackend: "sdl" | "dawn";
            verifyPatchIdentity?: boolean;
        }): {
            runtime: string[];
            sdl: string[];
            dawn: string[];
            vcpkgFeatures: string[];
        } => {
            const caseDir = mkdtempSync(join(root, "case-"));
            const nativeRoot = join(caseDir, "native");
            const srcDir = join(nativeRoot, "src");
            mkdirSync(srcDir, { recursive: true });
            copyFileSync(
                resolve("native/vcpkg.json"),
                join(nativeRoot, "vcpkg.json"),
            );
            populateBackendStubs(srcDir, [options.presentBackend]);
            const quotes = (items: readonly string[]): string =>
                items.map((item) => `"${cmakePath(item)}"`).join(" ");
            const runtimeSources = reachedRuntimeSources(options.features).map(
                (rel) => join(nativeRoot, rel),
            );
            const outFile = join(caseDir, "out.txt");
            const script = join(caseDir, "run.cmake");
            const lines = [
                `set(BBLITE_NATIVE_ROOT "${cmakePath(nativeRoot)}")`,
                `set(BBLITE_GENERATED_DIR "${cmakePath(caseDir)}")`,
                `set(BBLITE_BACKEND "${options.backend}")`,
                `set(BBLITE_BACKEND_SDL_GPU ${options.backend === "SDL_GPU" ? "ON" : "OFF"})`,
                `set(BBLITE_BACKEND_DAWN ${options.backend === "DAWN" ? "ON" : "OFF"})`,
                `set(BBLITE_MINSIZE ON)`,
                `set(BBLITE_SDL_TRIMMED ON)`,
                `set(BBLITE_VISUAL_CAPTURE ${options.visualCapture ? "ON" : "OFF"})`,
                `set(BBLITE_IMAGE_CODECS ${options.imageCodecs?.length ? quotes(options.imageCodecs) : '""'})`,
                `set(BBLITE_RUNTIME_FEATURES ${quotes(options.features)})`,
                `set(BBLITE_RUNTIME_SOURCES ${quotes(runtimeSources)})`,
                `set(VCPKG_MANIFEST_FEATURES "")`,
                `include("${cmakePath(resolve("native/dependency-features.cmake"))}")`,
                `include("${cmakePath(resolve("native/backend-sources.cmake"))}")`,
                ...(options.verifyPatchIdentity
                    ? [
                          `set(BBLITE_DAWN_DIR "${cmakePath(join(caseDir, "nonexistent-dawn"))}")`,
                          `set(BBLITE_SDL_DIR "")`,
                          `include("${cmakePath(resolve("native/patch-identity.cmake"))}")`,
                          `bblite_verify_dependency_artifacts()`,
                      ]
                    : []),
                `file(WRITE "${cmakePath(outFile)}" "RUNTIME=\${BBLITE_RUNTIME_SOURCES}\\nSDL=\${BBLITE_SDL_GPU_SOURCES}\\nDAWN=\${BBLITE_DAWN_SOURCES}\\nVCPKG=\${VCPKG_MANIFEST_FEATURES}\\\n")`,
            ];
            writeFileSync(script, lines.join("\n") + "\n");
            runCmakeScript(script);
            const parsed = Object.fromEntries(
                readFileSync(outFile, "utf8")
                    .trim()
                    .split(/\r?\n/)
                    .map((line) => {
                        const eq = line.indexOf("=");
                        return [line.slice(0, eq), line.slice(eq + 1)];
                    }),
            );
            const basenames = (val: string | undefined): string[] =>
                val
                    ? val
                          .split(";")
                          .filter(Boolean)
                          .map((p) => p.split("/").pop()!)
                          .sort()
                    : [];
            return {
                runtime: basenames(parsed.RUNTIME),
                sdl: basenames(parsed.SDL),
                dawn: basenames(parsed.DAWN),
                vcpkgFeatures: (parsed.VCPKG ?? "")
                    .split(";")
                    .filter(Boolean)
                    .sort(),
            };
        };

        const matrix: Array<{
            name: string;
            features: readonly Feature[];
            expectedSdl: string[];
            expectedDawn: string[];
            expectGpuShared: boolean;
        }> = [
            {
                name: "window",
                features: ["core", "backend:sdl", "platform:window"],
                expectedSdl: ["pal_sdl_gpu_window_presenter.cpp"],
                expectedDawn: ["pal_dawn_window_presenter.cpp"],
                expectGpuShared: true,
            },
            {
                name: "sprite",
                features: ["core", "backend:sdl", "renderer:sprite"],
                expectedSdl: ["pal_sdl_gpu_sprite.cpp"],
                expectedDawn: ["pal_dawn_sprite.cpp"],
                expectGpuShared: true,
            },
            {
                name: "effect",
                features: ["core", "backend:sdl", "renderer:effect"],
                expectedSdl: ["pal_sdl_gpu_effect.cpp"],
                expectedDawn: ["pal_dawn_effect.cpp"],
                expectGpuShared: true,
            },
            {
                name: "frame_graph",
                features: ["core", "backend:sdl", "renderer:frame-graph"],
                expectedSdl: ["pal_sdl_gpu_frame_graph.cpp"],
                expectedDawn: ["pal_dawn_frame_graph.cpp"],
                expectGpuShared: true,
            },
            {
                name: "text",
                features: ["core", "backend:sdl", "renderer:text"],
                expectedSdl: ["pal_sdl_gpu_sprite.cpp"],
                expectedDawn: ["pal_dawn_sprite.cpp"],
                expectGpuShared: true,
            },
            {
                name: "webgpu_device",
                features: ["core", "backend:sdl", "engine:webgpu-device"],
                expectedSdl: ["pal_sdl_gpu_webgpu_device.cpp"],
                expectedDawn: ["pal_dawn_webgpu_device.cpp"],
                expectGpuShared: true,
            },
            {
                name: "mesh_lod",
                features: ["core", "backend:sdl", "loader:mesh-lod"],
                expectedSdl: ["pal_sdl_gpu_library_textures.cpp"],
                expectedDawn: ["pal_dawn_library_textures.cpp"],
                expectGpuShared: true,
            },
            {
                name: "non-GPU",
                features: ["core", "backend:sdl"],
                expectedSdl: [],
                expectedDawn: [],
                expectGpuShared: false,
            },
        ];

        for (const entry of matrix) {
            // SDL_GPU with Dawn source files completely absent.
            const sdl = runMatrixCase({
                backend: "SDL_GPU",
                features: entry.features,
                presentBackend: "sdl",
                verifyPatchIdentity: true,
            });
            assert.deepEqual(
                sdl.sdl,
                entry.expectedSdl,
                `SDL_GPU ${entry.name}`,
            );
            assert.deepEqual(sdl.dawn, [], `SDL_GPU ${entry.name} dawn empty`);
            assert.equal(
                sdl.runtime.includes("pal_gpu_shared.cpp"),
                entry.expectGpuShared,
                `SDL_GPU ${entry.name} pal_gpu_shared`,
            );
            assert.equal(
                sdl.runtime.some((f) => f.startsWith("pal_dawn")),
                false,
                `SDL_GPU ${entry.name} no pal_dawn in runtime`,
            );

            // DAWN with SDL_GPU source files completely absent.
            const dawn = runMatrixCase({
                backend: "DAWN",
                features: entry.features,
                presentBackend: "dawn",
                verifyPatchIdentity: !entry.expectGpuShared,
            });
            assert.deepEqual(dawn.sdl, [], `DAWN ${entry.name} sdl empty`);
            assert.deepEqual(
                dawn.dawn,
                entry.expectedDawn,
                `DAWN ${entry.name}`,
            );
            assert.equal(
                dawn.runtime.includes("pal_gpu_shared.cpp"),
                entry.expectGpuShared,
                `DAWN ${entry.name} pal_gpu_shared`,
            );
            assert.equal(
                dawn.runtime.some((f) => f.startsWith("pal_sdl_gpu")),
                false,
                `DAWN ${entry.name} no pal_sdl_gpu in runtime`,
            );
        }

        // BBLITE_IMAGE_CODECS="" + visual capture OFF drops pal_image.cpp on non-GPU scenes.
        const noImage = runMatrixCase({
            backend: "SDL_GPU",
            features: ["core", "backend:sdl"],
            imageCodecs: [],
            visualCapture: false,
            presentBackend: "sdl",
        });
        assert.equal(noImage.runtime.includes("pal_image.cpp"), false);

        // Each feature whose code decodes or encodes compiles the image unit.
        for (const feature of [
            "ui:rml",
            "image:canvas-encode",
            "browser:image-bitmap",
            "environment:procedural-sky",
            "export:gltf",
            "loader:gltf",
            "loader:gltf-runtime",
            "renderer:sprite",
        ] as const)
            assert.ok(
                runMatrixCase({
                    backend: "SDL_GPU",
                    features: ["core", "backend:sdl", feature],
                    imageCodecs: [],
                    visualCapture: false,
                    presentBackend: "sdl",
                }).runtime.includes("pal_image.cpp"),
                feature,
            );

        // Any reached image codec or visual capture re-enables pal_image.cpp.
        const withPng = runMatrixCase({
            backend: "SDL_GPU",
            features: ["core", "backend:sdl"],
            imageCodecs: ["png"],
            visualCapture: false,
            presentBackend: "sdl",
        });
        assert.equal(withPng.runtime.includes("pal_image.cpp"), true);
        assert.ok(withPng.vcpkgFeatures.includes("png"));

        // Single-owner "json" vcpkg feature gating via native/dependency-features.cmake.
        const noJson = runMatrixCase({
            backend: "SDL_GPU",
            features: ["core", "backend:sdl", "renderer:scene"],
            presentBackend: "sdl",
        });
        assert.equal(noJson.vcpkgFeatures.includes("json"), false);
        for (const jsonFeature of [
            "export:gltf",
            "loader:gltf",
            "loader:gltf-runtime",
            "loader:babylon",
            "environment:env",
            "data:json",
        ] as const) {
            const withJson = runMatrixCase({
                backend: "SDL_GPU",
                features: ["core", "backend:sdl", jsonFeature],
                presentBackend: "sdl",
            });
            assert.ok(
                withJson.vcpkgFeatures.includes("json"),
                `dependency-features.cmake must add json for ${jsonFeature}`,
            );
        }
    },
);
