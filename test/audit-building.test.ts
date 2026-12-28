import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    historicalBuildCostMs,
    ninjaBuildCostMs,
    parseNinjaBuildOutputs,
} from "../src/build-scheduling.js";
import {
    generatorWouldReconfigure,
    parseNinjaRerunDependencies,
} from "../src/build-stamp.js";
import { compileOfflineShaders } from "../src/compile-shaders.js";
import { featureSources } from "../src/compiler/output-projection.js";
import type { Feature } from "../src/compiler/types.js";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import { reachedGeneratedSources } from "../src/generated-sources.js";
import { compilerClosureFiles } from "../src/generation-stamp.js";
import { CameraLowerer } from "../src/lowering/camera-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { applicationScenes } from "../src/scene-registry.js";
import {
    shippingConfigureArguments,
    shippingPlan,
} from "../src/shipping-demos.js";
import {
    installVcpkgManifestAsync,
    vcpkgManifestHash,
} from "../src/vcpkg-install.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const tools = discoverDevelopmentTools();
const sampleScene = applicationScenes[0]!;

function cmakePath(filePath: string): string {
    return filePath.replaceAll("\\", "/");
}

function runCmakeScript(scriptPath: string, args: string[] = []): string {
    assert.ok(tools.cmake, "CMake is required");
    const result = spawnSync(tools.cmake, [...args, "-P", scriptPath], {
        encoding: "utf8",
        windowsHide: true,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
}

// ---------------------------------------------------------------------------
// BD-1: Ninja cost filtering + hashed-object deduplication + stale cache prune
// ---------------------------------------------------------------------------

test("BD-1: parseNinjaBuildOutputs handles implicit outputs, escaped spaces, and line continuations", () => {
    const ninja = [
        "# header",
        "build a.obj | a.pdb: CXX a.cpp",
        "build dir/with$ space.obj $",
        "  dir/second.obj: CXX src.cpp",
        "build phony_target: phony a.obj",
    ].join("\n");
    const outputs = parseNinjaBuildOutputs(ninja);
    assert.deepEqual([...outputs].sort(), [
        "a.obj",
        "a.pdb",
        "dir/second.obj",
        "dir/with space.obj",
        "phony_target",
    ]);
});

test("BD-1: ninjaBuildCostMs filters by activeOutputs and collapses hashed content-addressed stems", () => {
    const log =
        [
            "# ninja log v5",
            "0\t1000\t100\tCMakeFiles/app.dir/foo-0123456789abcdef.cpp.obj\ta1",
            "0\t250\t200\tCMakeFiles/app.dir/foo-fedcba9876543210.cpp.obj\ta2",
            "0\t5000\t300\tCMakeFiles/app.dir/stale_removed.cpp.obj\ta3",
            "0\t400\t150\tCMakeFiles/app.dir/bar.cpp.obj\ta4",
        ].join("\n") + "\n";
    // Without activeOutputs: collapses foo-* onto latest mtime (250) + stale (5000) + bar (400) = 5650.
    assert.equal(ninjaBuildCostMs(log), 5650);
    // With activeOutputs excluding stale_removed: 250 + 400 = 650.
    const active = new Set([
        "CMakeFiles/app.dir/foo-fedcba9876543210.cpp.obj",
        "CMakeFiles/app.dir/bar.cpp.obj",
    ]);
    assert.equal(ninjaBuildCostMs(log, { activeOutputs: active }), 650);
});

test("BD-1: historicalBuildCostMs reads build.ninja to filter stale .ninja_log outputs", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-bd1-cost-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "CMakeCache.txt"),
        "CMAKE_GENERATOR:INTERNAL=Ninja\n",
    );
    writeFileSync(
        join(directory, ".ninja_log"),
        [
            "# ninja log v5",
            "0\t900\t100\tobjects/active.obj\ta1",
            "0\t4000\t200\torphan.obj\ta2",
        ].join("\n") + "\n",
    );
    writeFileSync(
        join(directory, "build.ninja"),
        "build objects\\active.obj: CXX active.cpp\n",
    );
    assert.equal(historicalBuildCostMs(directory, "Ninja"), 900);
});

test(
    "BD-1: bblite_prune_stale_cached_objects deletes orphaned hashed objects while preserving active ones",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-bd1-prune-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const binDir = join(root, "build");
        const objDir = join(binDir, "CMakeFiles", "bblite_native.dir", "cache");
        mkdirSync(objDir, { recursive: true });
        const activeBase = "scene_unit-0123456789abcdef.cpp";
        const staleBase = "scene_unit-fedcba9876543210.cpp";
        const activeObj = join(objDir, `${activeBase}.obj`);
        const activeDep = join(objDir, `${activeBase}.obj.d`);
        const staleObj = join(objDir, `${staleBase}.obj`);
        const staleDep = join(objDir, `${staleBase}.obj.d`);
        const unrelated = join(objDir, "manual.cpp.obj");
        for (const file of [
            activeObj,
            activeDep,
            staleObj,
            staleDep,
            unrelated,
        ])
            writeFileSync(file, "x");
        const script = join(root, "prune.cmake");
        writeFileSync(
            script,
            [
                `set(CMAKE_CURRENT_BINARY_DIR "${cmakePath(binDir)}")`,
                `set(BBLITE_NATIVE_CACHE_DIR "${cmakePath(join(root, "cache"))}")`,
                `set(BBLITE_NATIVE_ROOT "${cmakePath(resolve("native"))}")`,
                `set(BBLITE_GENERATED_DIR "${cmakePath(join(root, "generated"))}")`,
                `include("${cmakePath(resolve("native/native-header-cache.cmake"))}")`,
                `set_property(GLOBAL APPEND PROPERTY BBLITE_ACTIVE_CACHED_SOURCES "${activeBase}")`,
                `bblite_prune_stale_cached_objects()`,
            ].join("\n") + "\n",
        );
        runCmakeScript(script);
        assert.equal(existsSync(activeObj), true);
        assert.equal(existsSync(activeDep), true);
        assert.equal(existsSync(staleObj), false);
        assert.equal(existsSync(staleDep), false);
        assert.equal(existsSync(unrelated), true);
    },
);

// ---------------------------------------------------------------------------
// BD-2: clang-cl PCH restores C++20 STL + runtime.hpp with exception record
// ---------------------------------------------------------------------------

test("BD-2: native/CMakeLists.txt and native-header-cache.cmake wire forced-include exception records", () => {
    const cmake = readFileSync("native/CMakeLists.txt", "utf8");
    const headerCache = readFileSync(
        "native/native-header-cache.cmake",
        "utf8",
    );
    assert.match(cmake, /BBLITE_PCH_EXCEPTION_TYPES/);
    assert.match(cmake, /EXCEPTION_TYPES \$\{BBLITE_PCH_EXCEPTION_TYPES\}/);
    assert.match(headerCache, /EXCEPTION_TYPES/);
    assert.match(headerCache, /bblite_pch_exceptions-/);
    assert.match(headerCache, /\/FI\$\{exception_name\}/);
});

// ---------------------------------------------------------------------------
// BD-3: build-if-stale incremental / --src-only + compilerClosureFiles
// ---------------------------------------------------------------------------

test("BD-3: build-if-stale skips clean-dist on incremental rebuild, prunes deleted outputs, and supports --src-only", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-bd3-stale-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (rel: string, content: string): void => {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), content);
    };
    mkdirSync(join(root, "tools"), { recursive: true });
    for (const file of ["build-if-stale.mjs", "dist-access.mjs"])
        copyFileSync(resolve("tools", file), join(root, "tools", file));
    write("package.json", '{"name":"fixture"}\n');
    write("package-lock.json", '{"name":"fixture"}\n');
    write(
        "node_modules/@typescript/native/package.json",
        '{"version":"1.0.0"}\n',
    );
    write("node_modules/typescript/package.json", '{"version":"1.0.0"}\n');
    write("tsconfig.json", '{"compilerOptions":{"outDir":"dist"}}\n');
    write(
        "tsconfig.src.json",
        '{"extends":"./tsconfig.json","include":["src/**/*.ts"]}\n',
    );
    write("src/keep.ts", "export const keep = 1;\n");
    write("src/removed.ts", "export const removed = 1;\n");
    write("test/sample.test.ts", "export const sample = 1;\n");
    write(
        "tools/clean-dist.mjs",
        `import { appendFileSync, rmSync } from "node:fs";
appendFileSync("clean.log", "clean\\n");
rmSync("dist", { recursive: true, force: true });
`,
    );
    write(
        "node_modules/@typescript/native/bin/tsc",
        `import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
appendFileSync("tsc.log", args.join(" ") + "\\n");
const srcOnly = args.includes("tsconfig.src.json");
const dirs = srcOnly ? ["src"] : ["src", "test"];
for (const dir of dirs) {
    mkdirSync(join("dist", dir), { recursive: true });
    for (const file of readdirSync(dir)) {
        if (!file.endsWith(".ts")) continue;
        const base = file.slice(0, -3);
        writeFileSync(join("dist", dir, base + ".js"), "// " + file + "\\n");
        writeFileSync(join("dist", dir, base + ".d.ts"), "// dts\\n");
    }
}
`,
    );
    const runBuild = (args: string[] = []): string => {
        const result = spawnSync(
            process.execPath,
            [join(root, "tools/build-if-stale.mjs"), ...args],
            { cwd: root, encoding: "utf8", windowsHide: true },
        );
        assert.equal(result.status, 0, result.stdout + result.stderr);
        return result.stdout;
    };

    // Cold full build cleans dist once and invokes tsc once.
    runBuild();
    assert.equal(
        readFileSync(join(root, "clean.log"), "utf8").trim().split(/\r?\n/)
            .length,
        1,
    );
    assert.equal(existsSync(join(root, "dist/src/removed.js")), true);

    // Warm --src-only reuses full build without running tsc.
    const tscCountAfterCold = readFileSync(join(root, "tsc.log"), "utf8")
        .trim()
        .split(/\r?\n/).length;
    runBuild(["--src-only"]);
    assert.equal(
        readFileSync(join(root, "tsc.log"), "utf8").trim().split(/\r?\n/)
            .length,
        tscCountAfterCold,
    );

    // Deleting a source triggers incremental rebuild without clean-dist and prunes stale outputs.
    rmSync(join(root, "src/removed.ts"));
    runBuild(["--src-only"]);
    assert.equal(
        readFileSync(join(root, "clean.log"), "utf8").trim().split(/\r?\n/)
            .length,
        1,
        "incremental rebuild must not invoke clean-dist.mjs",
    );
    assert.equal(existsSync(join(root, "dist/src/removed.js")), false);
    assert.equal(existsSync(join(root, "dist/src/removed.d.ts")), false);
    assert.equal(existsSync(join(root, "dist/src/keep.js")), true);

    // Editing a test file leaves dist/src/keep.js untouched when running --src-only.
    const keepJs = join(root, "dist/src/keep.js");
    utimesSync(keepJs, 100, 100);
    const keepMtime = statSync(keepJs).mtimeMs;
    write("test/sample.test.ts", "export const sample = 2;\n");
    runBuild(["--src-only"]);
    assert.equal(statSync(keepJs).mtimeMs, keepMtime);
});

test("BD-3: compilerClosureFiles traces static, dynamic, require, and URL bridge edges while excluding non-compiler modules", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-bd3-closure-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (rel: string, content: string): void => {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), content);
    };
    write(
        "cli.js",
        `import { compile } from "./bblitec.js";
const source = 'await import("./pinned-example.js")';
const template = \`import { x } from "./other-example.js";\`;
// import "./commented-out.js";
/* import "./block-comment.js"; */
export const run = compile;
`,
    );
    write(
        "bblitec.js",
        `import "./side-effect.js";
export async function compile() {
    const bridge = new URL("./bridge/worker.mjs", import.meta.url);
    const dyn = await import("./dynamic-dep.js");
    return [bridge, dyn];
}
`,
    );
    write("side-effect.js", "export const ok = true;\n");
    write(
        "dynamic-dep.js",
        'const helper = require("./cjs-helper.cjs"); export default helper;\n',
    );
    write("cjs-helper.cjs", "module.exports = 1;\n");
    write("bridge/worker.mjs", "export const worker = true;\n");
    write("commented-out.js", "export const nope = 1;\n");
    write("block-comment.js", "export const nope = 2;\n");
    write("shipping-demos.js", "export const unrelated = true;\n");

    const closure = compilerClosureFiles(root);
    assert.ok(closure, "closure should resolve cleanly");
    const names = closure.map((file) =>
        file.slice(root.length + 1).replaceAll("\\", "/"),
    );
    assert.deepEqual(names, [
        "bblitec.js",
        "bridge/worker.mjs",
        "cjs-helper.cjs",
        "cli.js",
        "dynamic-dep.js",
        "side-effect.js",
    ]);
    write("dynamic-dep.js", 'requireModule("./missing.js");');
    assert.equal(compilerClosureFiles(root), undefined);
});

// ---------------------------------------------------------------------------
// BD-4 & NT-5: Backend source matrix + scene renderer feature gating + cache reconfigure
// ---------------------------------------------------------------------------

/** Canonical SDL_GPU unit basenames derived from native/backend-sources.cmake and featureSources. */
function canonicalSdlGpuUnits(): string[] {
    const units = new Set<string>();
    const backendSources = readFileSync("native/backend-sources.cmake", "utf8");
    for (const match of backendSources.matchAll(
        /\/src\/(pal_sdl_gpu[a-z0-9_]*\.cpp)\b/g,
    )) {
        units.add(match[1]!);
    }
    for (const sources of Object.values(featureSources)) {
        for (const source of sources) {
            const match = /^src\/(pal_sdl_gpu[a-z0-9_]*\.cpp)$/.exec(source);
            if (match) units.add(match[1]!);
        }
    }
    return [...units].sort();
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
    "BD-4 & NT-5: backend-sources.cmake gates optional scene units and selects strictly the requested backend(s)",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-bd4-nt5-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const probe = (
            backend: "SDL_GPU" | "DAWN" | "BOTH",
            runtimeFeatures: string[],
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
                    `set(BBLITE_RUNTIME_FEATURES ${quotes(runtimeFeatures)})`,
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

        // Core scene under SDL_GPU with Dawn files completely absent: only the 5 core scene units.
        const coreSdl = probe("SDL_GPU", [], ["pal_sdl_gpu.cpp"], ["sdl"]);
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
            [
                "shadow:pcf",
                "renderer:post-process",
                "renderer:ssao",
                "picking:gpu",
            ],
            ["pal_sdl_gpu.cpp"],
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
        const dawnOnly = probe("DAWN", [], allFamilies, ["dawn"]);
        assert.deepEqual(dawnOnly.sdl, []);
        for (const file of allFamilies) {
            assert.ok(
                dawnOnly.dawn.includes(file.replace("pal_sdl_gpu", "pal_dawn")),
                `missing Dawn twin for ${file}`,
            );
        }
        assert.ok(dawnOnly.runtime.includes("pal_gpu_shared.cpp"));

        // Non-GPU scene even under BOTH leaves BBLITE_DAWN_SOURCES empty.
        const nonGpu = probe("BOTH", [], ["pal.cpp"], ["sdl", "dawn"]);
        assert.deepEqual(nonGpu.sdl, []);
        assert.deepEqual(nonGpu.dawn, []);
    },
);

test("NT-5: native/CMakeLists.txt hoists BBLITE_BACKEND/BBLITE_MINSIZE before project() and gates Dawn on BBLITE_DAWN_SOURCES", () => {
    const cmake = readFileSync("native/CMakeLists.txt", "utf8");
    const patchIdentity = readFileSync("native/patch-identity.cmake", "utf8");
    const backendMatch = /set\(\s*BBLITE_BACKEND\b/.exec(cmake);
    const minsizeMatch = /option\(\s*BBLITE_MINSIZE\b/.exec(cmake);
    const projectMatch = /project\(babylon_lite_native\b/.exec(cmake);
    assert.ok(
        backendMatch && projectMatch && backendMatch.index < projectMatch.index,
        "BBLITE_BACKEND must precede project()",
    );
    assert.ok(
        minsizeMatch && projectMatch && minsizeMatch.index < projectMatch.index,
        "BBLITE_MINSIZE must precede project()",
    );
    const dawnBlockStart = cmake.indexOf("if(BBLITE_DAWN_SOURCES)");
    assert.ok(dawnBlockStart >= 0, "expected if(BBLITE_DAWN_SOURCES) block");
    const dawnBlock = cmake.slice(dawnBlockStart, dawnBlockStart + 2600);
    assert.match(dawnBlock, /find_package\(\s*Dawn/);
    assert.match(dawnBlock, /dawn::webgpu_dawn/);
    assert.match(dawnBlock, /BBLITE_HAS_DAWN=1/);
    assert.match(
        cmake,
        /if\(BBLITE_DAWN_SOURCES\)\s*list\(APPEND BBLITE_PCH_HEADERS <webgpu\/webgpu\.h>\)/,
    );
    assert.match(
        patchIdentity,
        /if\(BBLITE_BACKEND_DAWN AND BBLITE_DAWN_SOURCES\)/,
    );
    assert.doesNotMatch(cmake, /_bblite_saved_backend_dawn/);
});

test(
    "NT-5 & BD-9: single-backend compile-matrix across all 8 feature combinations, pal_image gating, and json vcpkg feature gating",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-nt5-matrix-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));

        const cmakeText = readFileSync("native/CMakeLists.txt", "utf8");
        const palImageStart = cmakeText.indexOf(
            "set(BBLITE_PAL_IMAGE_ACTIVE OFF)",
        );
        const palImageEnd = cmakeText.indexOf(
            'list(FILTER BBLITE_RUNTIME_SOURCES EXCLUDE REGEX "/src/pal_image\\\\.cpp$")',
            palImageStart,
        );
        assert.ok(palImageStart >= 0 && palImageEnd > palImageStart);
        const palImageBlockEnd = cmakeText.indexOf("endif()", palImageEnd);
        assert.ok(palImageBlockEnd > palImageEnd);
        const palImageGateBlock = cmakeText.slice(
            palImageStart,
            palImageBlockEnd + "endif()".length,
        );

        const canonicalRuntimeSources = (
            features: readonly Feature[],
        ): string[] => {
            const seen = new Set<string>();
            for (const feature of features) {
                for (const source of featureSources[feature]) {
                    seen.add(source);
                }
            }
            return [...seen];
        };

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
            palImageActive: string;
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
            const runtimeSources = canonicalRuntimeSources(
                options.features,
            ).map((rel) => join(nativeRoot, rel));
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
                palImageGateBlock,
                ...(options.verifyPatchIdentity
                    ? [
                          `set(BBLITE_DAWN_DIR "${cmakePath(join(caseDir, "nonexistent-dawn"))}")`,
                          `set(BBLITE_SDL_DIR "")`,
                          `include("${cmakePath(resolve("native/patch-identity.cmake"))}")`,
                          `bblite_verify_dependency_artifacts()`,
                      ]
                    : []),
                `file(WRITE "${cmakePath(outFile)}" "RUNTIME=\${BBLITE_RUNTIME_SOURCES}\\nSDL=\${BBLITE_SDL_GPU_SOURCES}\\nDAWN=\${BBLITE_DAWN_SOURCES}\\nVCPKG=\${VCPKG_MANIFEST_FEATURES}\\nPAL_IMAGE=\${BBLITE_PAL_IMAGE_ACTIVE}\\n")`,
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
                palImageActive: parsed.PAL_IMAGE ?? "",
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
        assert.equal(noImage.palImageActive, "OFF");
        assert.equal(noImage.runtime.includes("pal_image.cpp"), false);

        // Any reached image codec or visual capture re-enables pal_image.cpp.
        const withPng = runMatrixCase({
            backend: "SDL_GPU",
            features: ["core", "backend:sdl"],
            imageCodecs: ["png"],
            visualCapture: false,
            presentBackend: "sdl",
        });
        assert.equal(withPng.palImageActive, "ON");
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

test("BD-4: bblite_content_addressed_sources does not register generated .cpp files in CMAKE_CONFIGURE_DEPENDS", () => {
    const headerCache = readFileSync(
        "native/native-header-cache.cmake",
        "utf8",
    );
    const start = headerCache.indexOf(
        "function(bblite_content_addressed_sources",
    );
    const end = headerCache.indexOf("endfunction()", start);
    assert.ok(start >= 0 && end > start);
    const fnBody = headerCache.slice(start, end);
    assert.doesNotMatch(fnBody, /CMAKE_CONFIGURE_DEPENDS/);
});

// ---------------------------------------------------------------------------
// BD-5: compileOfflineShaders parallel DXC + in-flight deduplication
// ---------------------------------------------------------------------------

test(
    "BD-5: compileOfflineShaders compiles DXIL in parallel and deduplicates identical HLSL across directories",
    { skip: !tools.cmake || !tools.dxc },
    async (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-bd5-dxc-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const dirA = join(root, "scene-a", "upstream", "shaders");
        const dirB = join(root, "scene-b", "upstream", "shaders");
        mkdirSync(dirA, { recursive: true });
        mkdirSync(dirB, { recursive: true });
        // Identical HLSL across both scenes + one unique HLSL in scene-b.
        const sharedHlsl =
            "float4 main() : SV_Target0 { return float4(0.0, 0.0, 0.0, 1.0); }\n";
        const uniqueHlsl =
            "float4 main() : SV_Target0 { return float4(1.0, 0.0, 0.0, 1.0); }\n";
        writeFileSync(join(dirA, "mesh.fragment.hlsl"), sharedHlsl);
        writeFileSync(join(dirB, "mesh.fragment.hlsl"), sharedHlsl);
        writeFileSync(join(dirB, "extra.fragment.hlsl"), uniqueHlsl);

        const result = await compileOfflineShaders({
            directories: [dirA, dirB],
            repositoryRoot: root,
            target: "d3d12",
            tools: {
                dxc: tools.dxc,
                bbliteTint: undefined,
                cmake: tools.cmake,
            },
            cold: true,
        });
        assert.equal(result.directoriesCompiled, 2);
        assert.equal(result.compiled, 2);
        assert.equal(result.reused, 1);
        const dxilA = readFileSync(join(dirA, "mesh.fragment.dxil"));
        const dxilB = readFileSync(join(dirB, "mesh.fragment.dxil"));
        const dxilExtra = readFileSync(join(dirB, "extra.fragment.dxil"));
        assert.equal(dxilA.subarray(0, 4).toString("ascii"), "DXBC");
        assert.deepEqual(dxilA, dxilB);
        assert.equal(dxilExtra.subarray(0, 4).toString("ascii"), "DXBC");
    },
);

// ---------------------------------------------------------------------------
// BD-6: parseNinjaRerunDependencies + generatorWouldReconfigure + stamp-driven bblite_assets
// ---------------------------------------------------------------------------

test("BD-6: parseNinjaRerunDependencies extracts RERUN_CMAKE dependencies", () => {
    const ninja = [
        "build build.ninja: RERUN_CMAKE C$:/repo/native/CMakeLists.txt $",
        "  C$:/repo/native/backend-sources.cmake C$:/with$ space/features.cmake",
        "  pool = console",
    ].join("\n");
    assert.deepEqual(parseNinjaRerunDependencies(ninja), [
        "C:/repo/native/CMakeLists.txt",
        "C:/repo/native/backend-sources.cmake",
        "C:/with space/features.cmake",
    ]);
});

test("BD-6 & BD-4: generatorWouldReconfigure detects missing ccache, missing cache entries, rerun deps, and newer generated .cpp", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-bd6-reconfig-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const buildDir = join(root, "build");
    const genDir = join(root, "generated");
    const cacheDir = join(root, "cache");
    const nativeDir = join(root, "native");
    mkdirSync(join(buildDir, "CMakeFiles"), { recursive: true });
    mkdirSync(join(genDir, "upstream/src"), { recursive: true });
    mkdirSync(join(cacheDir, "sources"), { recursive: true });
    mkdirSync(join(nativeDir, "patches"), { recursive: true });

    const ccacheBin = join(root, "ccache.exe");
    const cachedUnit = join(cacheDir, "sources", "mod-0123456789abcdef.cpp");
    const genCpp = join(genDir, "upstream/src/mod.cpp");
    const rerunDep = join(nativeDir, "extra.cmake");
    const checkCache = join(buildDir, "CMakeFiles", "cmake.check_cache");
    writeFileSync(ccacheBin, "stub");
    writeFileSync(cachedUnit, "int x;\n");
    writeFileSync(genCpp, "int x;\n");
    writeFileSync(rerunDep, "# dep\n");
    writeFileSync(join(nativeDir, "CMakeLists.txt"), "project(x)\n");
    writeFileSync(join(nativeDir, "patches/manifest.json"), "{}\n");
    writeFileSync(checkCache, "# marker\n");

    const buildNinja = join(buildDir, "build.ninja");
    writeFileSync(
        join(buildDir, "CMakeCache.txt"),
        [
            "BBLITE_NATIVE_CACHE:BOOL=ON",
            `BBLITE_NATIVE_CACHE_DIR:PATH=${cmakePath(cacheDir)}`,
            `BBLITE_CCACHE:FILEPATH=${cmakePath(ccacheBin)}`,
        ].join("\n") + "\n",
    );
    const ninjaEsc = (p: string): string => cmakePath(p).replace(":", "$:");
    writeFileSync(
        buildNinja,
        [
            `build build.ninja: RERUN_CMAKE ${ninjaEsc(rerunDep)}`,
            `build mod.obj: CXX ${ninjaEsc(cachedUnit)}`,
        ].join("\n") + "\n",
    );

    // Push all inputs into the past relative to cmake.check_cache.
    const past = new Date(Date.now() - 60_000);
    for (const file of [
        ccacheBin,
        cachedUnit,
        genCpp,
        rerunDep,
        join(nativeDir, "CMakeLists.txt"),
        join(nativeDir, "patches/manifest.json"),
    ])
        utimesSync(file, past, past);
    const future = new Date(Date.now() + 5_000);
    utimesSync(checkCache, future, future);
    utimesSync(buildNinja, future, future);

    // Baseline: nothing triggers reconfigure.
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 1. Newer generated .cpp under native cache triggers reconfigure (BD-4).
    const newer = new Date(Date.now() + 20_000);
    utimesSync(genCpp, newer, newer);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    utimesSync(genCpp, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 2. Newer RERUN_CMAKE dependency triggers reconfigure (BD-6).
    utimesSync(rerunDep, newer, newer);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    utimesSync(rerunDep, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 3. Missing referenced cache entry in build.ninja triggers reconfigure (BD-6).
    rmSync(cachedUnit);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    writeFileSync(cachedUnit, "int x;\n");
    utimesSync(cachedUnit, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // A cached copy also has to move when a source is rewritten with an old mtime.
    const configured = new Date(Date.now() - 10_000);
    utimesSync(checkCache, configured, configured);
    writeFileSync(genCpp, "int y;\n");
    utimesSync(genCpp, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    utimesSync(checkCache, future, future);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 4. Missing BBLITE_CCACHE binary triggers reconfigure (BD-6).
    rmSync(ccacheBin);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
});

test("BD-6: bblite_assets uses a stamp-driven custom command", () => {
    assert.match(
        readFileSync("native/CMakeLists.txt", "utf8"),
        /include\("\$\{BBLITE_NATIVE_ROOT\}\/asset-deployment\.cmake"\)/,
    );
    const cmake = readFileSync("native/asset-deployment.cmake", "utf8");
    assert.match(cmake, /bblite_assets_stamp/);
    assert.match(
        cmake,
        /add_custom_command\(\s*OUTPUT "\$\{bblite_assets_stamp\}"/,
    );
    assert.match(
        cmake,
        /add_custom_target\(\s*bblite_assets ALL\s+DEPENDS "\$\{bblite_assets_stamp\}"/,
    );
});

// ---------------------------------------------------------------------------
// BD-8: Shipping pipeline optimizations (shared RmlUi, Ninja deps, /GL, win32 cache off)
// ---------------------------------------------------------------------------

test("BD-8: shippingPlan shares rmlUiDirectory across codec profiles, preserves dependency-features json gating, and disables native cache on win32", () => {
    const root = resolve("artifacts/bd8-plan-fixture");
    const plan = shippingPlan(
        root,
        [
            {
                scene: sampleScene,
                reached: {
                    features: ["png", "ui"],
                    codecs: ["png"],
                    runtime: ["ui:rml"],
                },
            },
            {
                scene: { ...sampleScene, id: "second" },
                reached: {
                    features: ["webp", "ui", "json"],
                    codecs: ["webp"],
                    runtime: ["ui:rml", "loader:gltf"],
                },
            },
        ],
        undefined,
        "win32",
    );
    assert.equal(plan.profiles.length, 2);
    assert.notEqual(
        plan.scenes[0]!.installedDirectory,
        plan.scenes[1]!.installedDirectory,
        "different codec sets still keep separate vcpkg profiles",
    );
    assert.equal(
        plan.scenes[0]!.rmlUiDirectory,
        plan.scenes[1]!.rmlUiDirectory,
        "RmlUi directory is shared across codec profiles on the same triplet",
    );
    assert.equal(plan.profiles[0]!.features.includes("json"), false);
    assert.equal(plan.profiles[1]!.features.includes("json"), true);

    const winArgs = shippingConfigureArguments(
        root,
        plan.scenes[0]!,
        { compiler: "cl", ninja: "ninja" },
        "vcpkg.cmake",
    );
    assert.ok(winArgs.includes("-DBBLITE_NATIVE_CACHE=OFF"));
    assert.match(vcpkgManifestHash(), /^[0-9a-f]{12}$/);
    assert.equal(typeof installVcpkgManifestAsync, "function");

    // BD-9: json vcpkg feature selection has a single owner (native/dependency-features.cmake).
    const shippingDemosSrc = readFileSync("src/shipping-demos.ts", "utf8");
    assert.doesNotMatch(shippingDemosSrc, /JSON_RUNTIME_FEATURES/);
    const nativeCmake = readFileSync("native/CMakeLists.txt", "utf8");
    assert.match(
        nativeCmake,
        /if\("json" IN_LIST BBLITE_DEPENDENCIES\)\s*find_package\(nlohmann_json/,
        "native/CMakeLists.txt links the dependencies dependency-features.cmake selected",
    );
    assert.match(
        nativeCmake,
        /find_package\(nlohmann_json CONFIG REQUIRED\)/,
        "native/CMakeLists.txt must still find nlohmann_json when json runtime features are active",
    );
    assert.match(
        nativeCmake,
        /nlohmann_json::nlohmann_json/,
        "native/CMakeLists.txt must still link nlohmann_json::nlohmann_json when json runtime features are active",
    );
});

test("BD-8: PowerShell dependency builders use MSVC Ninja + /GL and content-hashed RmlUi freetype ABI", () => {
    const toolsMod = readFileSync("tools/bblite-tools.psm1", "utf8");
    assert.match(toolsMod, /function Get-WindowsSdkLayout/);
    assert.match(toolsMod, /function Get-MsvcNinjaToolchain/);
    assert.match(toolsMod, /function Reset-MismatchedCMakeGenerator/);
    assert.match(toolsMod, /function Use-WindowsNinjaToolchain/);
    for (const scriptName of [
        "tools/build-sdl-min.ps1",
        "tools/build-labsound.ps1",
        "tools/build-dawn-min.ps1",
        "tools/build-rmlui.ps1",
    ]) {
        const text = readFileSync(scriptName, "utf8");
        assert.match(text, /Use-WindowsNinjaToolchain/, scriptName);
    }
    const sdlMin = readFileSync("tools/build-sdl-min.ps1", "utf8");
    assert.match(sdlMin, /CMAKE_C_FLAGS_MINSIZEREL=.*\/GL/);
    assert.match(sdlMin, /CMAKE_CXX_FLAGS_MINSIZEREL=.*\/GL/);
    const prep = readFileSync("tools/prepare-shipping-dependency.ps1", "utf8");
    assert.match(prep, /'dawn'/);
    assert.match(prep, /\$pkg-abi=/);
    assert.match(prep, /vcpkg_abi_info\.txt/);
    assert.match(prep, /Where-Object \{ \$_ -ne 'FreetypeRoot' \}/);
    assert.match(prep, /Assert-PatchIdentity/);
});

// ---------------------------------------------------------------------------
// BD-9: json vcpkg feature, pal_image gating, content-addressed app sources, camera split
// ---------------------------------------------------------------------------

test("BD-9: native/vcpkg.json moves nlohmann-json to optional json feature", () => {
    const manifest = JSON.parse(readFileSync("native/vcpkg.json", "utf8")) as {
        dependencies: Array<string | { name: string }>;
        features: Record<
            string,
            { dependencies?: Array<string | { name: string }> }
        >;
    };
    const rootNames = manifest.dependencies.map((d) =>
        typeof d === "string" ? d : d.name,
    );
    assert.equal(rootNames.includes("nlohmann-json"), false);
    const jsonDeps = (manifest.features.json?.dependencies ?? []).map((d) =>
        typeof d === "string" ? d : d.name,
    );
    assert.ok(jsonDeps.includes("nlohmann-json"));
});

test(
    "BD-9: bblite_content_addressed_application_sources normalizes ../application.hpp and separates app-header units",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-bd9-appsrc-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const genDir = join(root, "generated");
        const cacheDir = join(root, "cache");
        mkdirSync(join(genDir, "sources/sub"), { recursive: true });
        const withHeader = join(genDir, "sources/sub/scene_part.cpp");
        const standalone = join(genDir, "sources/standalone.cpp");
        const conditional = join(genDir, "sources/conditional.cpp");
        const local = join(genDir, "sources/local.cpp");
        const bomHeader = join(genDir, "sources/sub/bom.cpp");
        const bomLocal = join(genDir, "sources/sub/bom-local.cpp");
        writeFileSync(bomHeader, '\uFEFF#include "../application.hpp"\n');
        writeFileSync(
            bomLocal,
            '\uFEFF#include "local.hpp"\n#include "../application.hpp"\n',
        );
        writeFileSync(
            local,
            '#include "application.hpp"\r\nint v = 1;\r\n  # include "local.hpp"\r\n',
        );
        writeFileSync(
            conditional,
            '#define LOCAL_OPTION 1\n#include "application.hpp"\n',
        );
        writeFileSync(
            withHeader,
            '#include "../application.hpp"\nint part() { return 1; }\n',
        );
        writeFileSync(standalone, "int solo() { return 2; }\n");
        const outFile = join(root, "out.txt");
        const script = join(root, "run.cmake");
        writeFileSync(
            script,
            [
                `set(CMAKE_CURRENT_BINARY_DIR "${cmakePath(join(root, "build"))}")`,
                `set(BBLITE_NATIVE_CACHE_DIR "${cmakePath(cacheDir)}")`,
                `set(BBLITE_NATIVE_ROOT "${cmakePath(resolve("native"))}")`,
                `set(BBLITE_GENERATED_DIR "${cmakePath(genDir)}")`,
                `include("${cmakePath(resolve("native/native-header-cache.cmake"))}")`,
                `bblite_content_addressed_application_sources(ALL_OUT APP_OUT PREAMBLE "${cmakePath(withHeader)}" "${cmakePath(standalone)}" "${cmakePath(conditional)}" "${cmakePath(bomHeader)}" "${cmakePath(bomLocal)}" "${cmakePath(local)}")`,
                `file(WRITE "${cmakePath(outFile)}" "ALL=\${ALL_OUT}\\nAPP=\${APP_OUT}\\nPREAMBLE=\${PREAMBLE}\\n")`,
            ].join("\n") + "\n",
        );
        runCmakeScript(script);
        const lines = Object.fromEntries(
            readFileSync(outFile, "utf8")
                .trim()
                .split(/\r?\n/)
                .map((l) => [
                    l.slice(0, l.indexOf("=")),
                    l.slice(l.indexOf("=") + 1),
                ]),
        );
        const allOut = (lines.ALL ?? "").split(";").filter(Boolean);
        const appOut = (lines.APP ?? "").split(";").filter(Boolean);
        assert.equal(allOut.length, 6);
        assert.equal(appOut.length, 5);
        assert.equal(allOut.at(-2), cmakePath(bomLocal));
        assert.equal(appOut.at(-2), cmakePath(bomLocal));
        assert.equal(allOut.at(-1), cmakePath(local));
        assert.equal(appOut.at(-1), cmakePath(local));
        assert.deepEqual(lines.PREAMBLE?.split(";"), [appOut[0], appOut[2]]);
        assert.equal(
            readFileSync(appOut[2]!, "utf8").replaceAll("\r\n", "\n"),
            '\uFEFF#include "application.hpp"\n',
        );
        const normalizedCopy = readFileSync(appOut[0]!, "utf8");
        assert.equal(
            normalizedCopy.replaceAll("\r\n", "\n"),
            '#include "application.hpp"\nint part() { return 1; }\n',
        );
        assert.doesNotMatch(normalizedCopy, /\.\.\/application\.hpp/);
    },
);

test("BD-9: CameraLowerer splits camera_math.cpp from camera_arc_rotate.cpp and links free-only scenes without arc-rotate", (t) => {
    // 1. Reachability table narrows camera_arc_rotate.cpp to arc-rotate/default only.
    for (const nonArc of [
        "camera:free",
        "camera:geospatial",
        "camera:view-projection",
        "renderer:scene",
    ] as const) {
        const reached = reachedGeneratedSources([nonArc]);
        assert.ok(
            reached.includes("upstream/src/camera_math.cpp"),
            `${nonArc} must pull upstream/src/camera_math.cpp`,
        );
        assert.ok(
            !reached.includes("upstream/src/camera_arc_rotate.cpp"),
            `${nonArc} must not pull upstream/src/camera_arc_rotate.cpp`,
        );
    }
    for (const arcUser of ["camera:arc-rotate", "camera:default"] as const) {
        const reached = reachedGeneratedSources([arcUser]);
        assert.ok(
            reached.includes("upstream/src/camera_math.cpp"),
            `${arcUser} must pull upstream/src/camera_math.cpp`,
        );
        assert.ok(
            reached.includes("upstream/src/camera_arc_rotate.cpp"),
            `${arcUser} must pull upstream/src/camera_arc_rotate.cpp`,
        );
    }

    // 2. Lowered units separate shared math from create_arc_rotate_camera.
    const context = new LoweringContext();
    const lowerer = new CameraLowerer(context);
    const math = lowerer.lowerCameraMath();
    const arcOnly = lowerer.lowerArcRotateOnlyFactory();
    const free = lowerer.lowerFreeFactory();
    const controls = lowerer.lowerControls();

    assert.match(math.header, /arc_rotate_eye_position/);
    assert.match(math.header, /camera_world_matrix/);
    assert.match(math.header, /camera_position/);
    assert.doesNotMatch(math.source, /create_arc_rotate_camera/);

    assert.equal(arcOnly.header, "");
    assert.match(arcOnly.source, /create_arc_rotate_camera/);
    assert.doesNotMatch(arcOnly.source, /camera_world_matrix/);
    assert.doesNotMatch(arcOnly.source, /camera_position\s*\(/);

    // Controls and platform header must not depend on create_arc_rotate_camera.
    assert.doesNotMatch(controls.source, /create_arc_rotate_camera/);
    assert.doesNotMatch(
        readFileSync("native/src/pal_camera_controls.hpp", "utf8"),
        /create_arc_rotate_camera/,
    );

    // 3. Compile and link a camera:free-only native program without camera_arc_rotate.cpp.
    const native = optionalNativeFixtureTools(false);
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const dir = mkdtempSync(join(tmpdir(), "bblite-bd9-free-cam-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const headers = join(dir, "bblite/upstream");
    mkdirSync(headers, { recursive: true });
    writeFileSync(join(headers, "camera_math.hpp"), math.header);
    writeFileSync(join(headers, "camera_controls.hpp"), controls.header);
    writeFileSync(
        join(headers, "pinned_matrix.hpp"),
        pinnedMatrixHeader(context),
    );

    const output = runGeneratedProgram(
        native,
        "bd9-free-camera-only",
        `
#include <bblite/runtime.hpp>
#include <iostream>
${math.source}
${free.source}
${controls.source}
int main() {
    using namespace bbl;
    using namespace bbl::upstream;
    Engine engine;
    const CameraHandle handle = create_free_camera(engine, {2.0, 3.0, 4.0}, {0.0, 0.0, 1.0});
    CameraRecord& camera = handle_at(engine.cameras, handle);
    const Vec3d eye = camera_position(camera);
    const auto world = camera_world_matrix(camera);
    std::cout << eye.x << "," << eye.y << "," << eye.z << "," << world[12] << "\\n";
    return 0;
}
`,
        { flags: [`/I${dir}`] },
    );
    assert.equal(output.trim(), "2,3,4,2");
});
