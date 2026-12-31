import assert from "node:assert/strict";
import { regexText } from "./regex.js";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from "node:http";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";

import type { Feature } from "../src/compiler/types.js";
import { pinnedDepthStateHeader } from "../src/lowering/pinned-depth-state.js";
import {
    discoverDevelopmentTools,
    discoverWindowsBuildTools,
    findExecutable,
    type DevelopmentTools,
    type WindowsBuildTools,
} from "../src/development-tools.js";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { pinnedVec3Header } from "../src/lowering/pinned-vec3.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { artifactPatchState } from "../src/patch-inventory.js";
import {
    featureMacros,
    featureMacroValue,
    renderFeatureMacroHeaders,
    type FeatureMacroReach,
} from "../src/feature-macros.js";
import {
    DEFAULT_UPSTREAM_EMIT_OPTIONS,
    emitUpstreamGenerated,
    type UpstreamEmitOptions,
} from "../src/upstream-lower.js";
import { developmentVcpkgInstall } from "../src/vcpkg-install.js";
import { sceneAggregateSources } from "../src/native-scene-sources.js";
import {
    fixtureCompilePlan,
    includeNotes,
    runCompiler,
    runFixtureCompiler,
    sharedFixtureBuildCache,
    type FixtureCompile,
} from "./native-fixture-cache.js";
import { nativeUnitSource, unitNativeSources } from "./unit-native-sources.js";
import { runCaptured } from "../src/tooling/logged-process.js";

/** The development vcpkg install for `triplet` (the one scene builds link against). */
export function developmentVcpkgRoot(triplet = "x64-windows"): string {
    return resolve(developmentVcpkgInstall().installedDirectory, triplet);
}

export const nativeFixtureVcpkgRoot = developmentVcpkgRoot();

let developmentTools: DevelopmentTools | undefined;
const fixtureLibraries = new Map<"labsound" | "rmlui", string | undefined>();

/**
 * The pinned library install fixtures link, as the native configure finds
 * it (`BBLITE_LABSOUND_DIR`, `BBLITE_RMLUI_DIR`), or undefined when it is
 * absent. A present install not recorded as built from the pin's source
 * and patch series throws: a fixture would otherwise test a library no
 * scene links (a LabSound without 0007-output-in-place-bus corrupts the
 * heap intermittently).
 */
export function nativeFixtureLibrary(
    library: "labsound" | "rmlui",
): string | undefined {
    if (fixtureLibraries.has(library)) return fixtureLibraries.get(library);
    const tools = (developmentTools ??= discoverDevelopmentTools());
    const [installed, directory, script] =
        library === "labsound"
            ? [tools.labSoundInstalled, tools.labSoundDirectory, "labsound"]
            : [tools.rmlUiInstalled, tools.rmlUiDirectory, "rmlui"];
    if (installed) {
        if (!tools.cmake)
            throw new Error(
                `CMake is required to verify the ${library} record.`,
            );
        // The variants each library records, as `dependencyPatchRecords` checks them.
        const record = artifactPatchState(
            tools.cmake,
            library,
            directory,
            library === "rmlui" ? [] : undefined,
        );
        if (record.state !== "current")
            throw new Error(
                `${library} at ${directory} ${record.detail}; rebuild it with tools/build-${script}.ps1 or point its BBLITE_*_DIR at a current build.`,
            );
    }
    fixtureLibraries.set(library, installed ? directory : undefined);
    return fixtureLibraries.get(library);
}

/** Isolate contiguous emitted helpers, refusing a missing or reversed boundary. */
export function cppSection(
    source: string,
    first: string,
    next: string,
): string {
    const start = source.indexOf(first),
        end = source.indexOf(next, start);
    assert.ok(start >= 0 && end > start, `${first} through ${next}`);
    return source.slice(start, end);
}

/** Writes the generated depth convention, which the GPU headers read, under an include folder. */
export function writePinnedDepthState(include: string): void {
    const directory = join(include, "bblite/upstream");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "pinned_depth_state.hpp"),
        pinnedDepthStateHeader(new LoweringContext()),
    );
}

/**
 * Isolate a namespace-level record, including its member implementations,
 * read as `cppFunction` reads a function.
 */
export function cppRecord(source: string, signature: string): string {
    const units = source.includes(signature)
        ? source
        : unitNativeSources(source);
    const start = units.indexOf(signature);
    const end = units.indexOf("\n};", start);
    assert.ok(start >= 0 && end > start, signature);
    return units.slice(start, end + 3);
}

/**
 * Isolate a declaration of a lowered unit for a CPU fixture without changing
 * its body, read from its native includes when the generated text has none.
 */
export function cppFunction(source: string, signature: string): string {
    const found =
        findCppFunction(source, signature) ??
        findCppFunction(unitNativeSources(source), signature);
    assert.ok(found, signature);
    return found;
}

function findCppFunction(
    source: string,
    signature: string,
): string | undefined {
    const pattern = signature
        .trim()
        .split(/(\s+)/)
        .map((part, index, parts) =>
            /^\s+$/.test(part)
                ? /\w$/.test(parts[index - 1]!) && /^\w/.test(parts[index + 1]!)
                    ? "\\s+"
                    : "\\s*"
                : regexText(part),
        )
        .join("");
    for (const match of source.matchAll(new RegExp(pattern, "g"))) {
        const start = match.index;
        let open: number;
        if (
            signature.trimEnd().endsWith("{") ||
            /^(?:struct|class|enum)\b/.test(signature)
        ) {
            open = source.indexOf("{", start);
        } else {
            let parameters = source.indexOf("(", start),
                parameterDepth = 1;
            assert.ok(parameters >= 0, signature);
            while (parameterDepth && ++parameters < source.length) {
                if (source[parameters] === "(") ++parameterDepth;
                if (source[parameters] === ")") --parameterDepth;
            }
            assert.equal(parameterDepth, 0);
            open = source.indexOf("{", parameters);
            if (source.slice(parameters + 1, open).includes(";")) continue;
        }
        assert.ok(open >= 0, signature);
        let depth = 1,
            end = open + 1;
        while (depth && end < source.length) {
            const char = source[end++];
            if (char === "{") ++depth;
            if (char === "}") --depth;
        }
        assert.equal(depth, 0);
        return source.slice(start, end);
    }
    return undefined;
}

/**
 * Isolate a function's declaration (through its `;`), which carries the
 * default arguments its out-of-line definition does not repeat.
 */
export function cppDeclaration(source: string, signature: string): string {
    let from = source.indexOf(signature);
    while (from >= 0) {
        let parameters = source.indexOf("(", from),
            depth = 1;
        while (depth && ++parameters < source.length) {
            if (source[parameters] === "(") ++depth;
            if (source[parameters] === ")") --depth;
        }
        const semicolon = source.indexOf(";", parameters),
            brace = source.indexOf("{", parameters);
        if (semicolon >= 0 && (brace < 0 || semicolon < brace))
            return source.slice(from, semicolon + 1);
        from = source.indexOf(signature, from + signature.length);
    }
    assert.fail(signature);
}

/** The registration of the scenes a mesh's material setter reaches, which lowered setters call. */
export function meshMaterialSceneOwners(): string {
    const unit = nativeUnitSource("units/scene_core.hpp");
    return ["insert", "erase"]
        .map((verb) =>
            cppFunction(unit, `inline void ${verb}_mesh_material_scene(`),
        )
        .join("\n");
}

/**
 * The GPU backends' shared concerns as one text, in the order
 * their implementation units include them, then the units holding their bodies:
 * what a fixture that lifts the shared helpers by name reads, whichever
 * concern header or unit holds one.
 */
export function sharedGpuSource(): string {
    const units = sharedGpuUnits.map((unit) => readFileSync(unit, "utf8"));
    const headers = new Set(
        units.flatMap((source) =>
            [...source.matchAll(/^#include "(pal_gpu_\w+\.hpp)"/gm)].map(
                (match) => match[1]!,
            ),
        ),
    );
    return [
        ...[...headers].map((name) =>
            readFileSync(join("native/src", name), "utf8"),
        ),
        ...units,
    ].join("\n");
}

/** A scene renderer backend's files: its state header, family units and driver. */
export function sceneBackendFiles(backend: "sdl" | "dawn"): string[] {
    const stem = backend === "sdl" ? "pal_sdl_gpu" : "pal_dawn";
    return [
        `native/src/${stem}_scene.hpp`,
        ...sceneAggregateSources(`native/src/${stem}_scene_all.cpp`),
    ];
}

/**
 * A scene renderer backend as one text, header first and driver last: what
 * a fixture that lifts the backend's code by name reads, whichever of its
 * units holds it.
 */
export function sceneBackendSource(backend: "sdl" | "dawn"): string {
    return sceneBackendFiles(backend)
        .map((file) => readFileSync(file, "utf8"))
        .join("\n");
}

/** The units holding the shared GPU helpers' bodies, for a fixture to link. */
const sharedGpuUnits = [
    "native/src/pal_gpu_frame.cpp",
    "native/src/pal_gpu_images.cpp",
    "native/src/pal_gpu_shared.cpp",
] as const;

/** Sibling units of `pal_physics_bullet.cpp`, for fixtures that `#include` it. */
const physicsBulletSiblingSources = [
    "native/src/pal_physics_bullet_constraints.cpp",
    "native/src/pal_physics_bullet_queries.cpp",
    "native/src/pal_physics_bullet_shapes.cpp",
    "native/src/pal_physics_bullet_bodies.cpp",
] as const;

/** Sibling units of `pal_audio_labsound.cpp`, for fixtures that `#include` it. */
const audioLabSoundSiblingSources = [
    "native/src/pal_audio_labsound_nodes.cpp",
    "native/src/pal_audio_labsound_decode.cpp",
    "native/src/pal_audio_labsound_media.cpp",
] as const;

/** Sibling units of `pal_ui_rml.cpp`, for fixtures that `#include` it. */
const uiRmlSiblingSources = [
    "native/src/pal_ui_rml_dom.cpp",
    "native/src/pal_ui_rml_media.cpp",
    "native/src/pal_ui_rml_style.cpp",
    "native/src/pal_ui_rml_projection.cpp",
    "native/src/pal_ui_rml_events.cpp",
    "native/src/pal_ui_rml_render.cpp",
] as const;

/**
 * The RmlUi PAL as one text, internal header first and runtime/family units
 * after: what a test inspecting the UI PAL's implementation reads, whichever
 * split unit holds it.
 */
export function uiRmlSource(): string {
    return [
        "native/src/pal_ui_rml_internal.hpp",
        "native/src/pal_ui_rml.cpp",
        ...uiRmlSiblingSources,
    ]
        .map((file) => readFileSync(file, "utf8"))
        .join("\n");
}

/** Header-only fixtures can opt out of the installed-library prerequisite. */
export function optionalNativeFixtureTools(
    requireVcpkg = true,
): WindowsBuildTools | undefined {
    if (
        process.platform !== "win32" ||
        (requireVcpkg && !existsSync(nativeFixtureVcpkgRoot))
    ) {
        return undefined;
    }
    try {
        return discoverWindowsBuildTools("clangcl");
    } catch (error) {
        if (error instanceof Error) return undefined;
        throw error;
    }
}

/**
 * The build a direct fixture stands for where its own flags are silent: the
 * scene runtime with animation, sprites, shadows, gizmos and image decoding,
 * visual capture, and the development asset and shader directories.
 *
 * As in the product build, build options are compile definitions and every
 * feature-keyed macro is a header rendered from the one table
 * (`src/feature-macros.ts`): 1 for the features below, and for each
 * `/D<macro>=0|1` a fixture passes, which the harness moves into the headers.
 */
const nativeFixtureBuildOptions: ReadonlyMap<string, string> = new Map([
    ["BBLITE_ASSET_DIR", '"assets"'],
    ["BBLITE_GPU_SHADER_DIR", '"shaders"'],
    ["BBLITE_VISUAL_CAPTURE", "1"],
    ["BBLITE_AUDIO_CAPTURE", "0"],
    ["BBLITE_CHECKED_HANDLES", "0"],
    ["BBLITE_SEPARATE_RUNTIME_UNITS", "0"],
    ["BBLITE_HAS_SDL_GPU", "0"],
    ["BBLITE_HAS_DAWN", "0"],
    ["BBLITE_DAWN_DXC", "0"],
    ["BBLITE_HAS_YYJSON", "0"],
    ["BT_THREADSAFE", "1"],
]);
const nativeFixtureReach: FeatureMacroReach = {
    features: [
        "animation:property",
        "sprite:2d",
        "sprite:animation",
        "shadow:pcf",
        "gizmo:utility-layer",
        "gizmo:camera",
        "gizmo:light",
    ] satisfies Feature[],
    imageCodecs: ["png"],
};

/** Install roots whose headers are external, as imported targets are. */
const thirdPartyIncludeRoots = [
    nativeFixtureVcpkgRoot,
    resolve("artifacts/tools"),
].map((root) => `${root.toLowerCase()}\\`);

function isThirdPartyInclude(path: string): boolean {
    const resolved = `${resolve(path).toLowerCase()}\\`;
    return thirdPartyIncludeRoots.some((root) => resolved.startsWith(root));
}

/** The folder header that includes every macro header (`/FI`). */
const fixtureMacroPrelude = "bblite-fixture-features.hpp";

/**
 * The content-addressed folder holding every feature macro header at the
 * values given, and a prelude including all of them: a fixture compiles
 * slices of units whose own includes it does not carry, so every macro is
 * defined in every fixture unit, 0 or 1. Written once per value set.
 */
function fixtureMacroFolder(overrides: ReadonlyMap<string, boolean>): string {
    const macros = renderFeatureMacroHeaders(
        (row) =>
            overrides.get(row.macro) ??
            featureMacroValue(row, nativeFixtureReach),
    );
    const headers = new Map([
        ...macros,
        [
            fixtureMacroPrelude,
            `#pragma once\n${[...macros.keys()]
                .map((include) => `#include <${include}>\n`)
                .join("")}`,
        ],
    ]);
    const identity = createHash("sha256");
    for (const [include, text] of headers)
        identity.update(`${include}\n${text}`);
    const folder = resolve(
        "artifacts/native-fixture-macros",
        identity.digest("hex").slice(0, 16),
    );
    if (existsSync(join(folder, "complete"))) return folder;
    for (const [include, text] of headers) {
        const path = join(folder, include);
        if (existsSync(path)) continue;
        mkdirSync(dirname(path), { recursive: true });
        // Concurrent fixtures render the same bytes; a rename keeps a
        // reader from ever seeing a partial header.
        const temporary = `${path}.${process.pid}.tmp`;
        writeFileSync(temporary, text);
        try {
            renameSync(temporary, path);
        } catch (error) {
            // Another fixture may have published this immutable header while a
            // compiler opened it. Windows then refuses its replacement.
            if (!existsSync(path) || readFileSync(path, "utf8") !== text)
                throw error;
            rmSync(temporary);
        }
    }
    writeFileSync(join(folder, "complete"), "");
    return folder;
}

interface ProductCompileOptions {
    readonly msvc: readonly string[];
    readonly clang: readonly string[];
    readonly posix: readonly string[];
}

let productOptions: ProductCompileOptions | undefined;

/**
 * The product's compile options as `native/CMakeLists.txt` gives
 * `bblite_core`: its C++ standard and options for each compiler, with
 * CMake's default dynamic runtime. The float model and source charset stay
 * at their defaults, as the product leaves them.
 */
function productCompileOptions(): ProductCompileOptions {
    if (productOptions) return productOptions;
    const cmake = readFileSync(resolve("native/CMakeLists.txt"), "utf8");
    const standard =
        /target_compile_features\(bblite_core INTERFACE cxx_std_(\d+)\)/.exec(
            cmake,
        );
    const options =
        /if\(MSVC\)\s*target_compile_options\(bblite_core INTERFACE ([^)]*)\)\s*if\(CMAKE_CXX_COMPILER_ID STREQUAL "MSVC"\)\s*target_compile_options\(bblite_core INTERFACE ([^)]*)\)\s*else\(\)\s*target_compile_options\(bblite_core INTERFACE ([^)]*)\)\s*endif\(\)\s*else\(\)\s*target_compile_options\(bblite_core INTERFACE ([^)]*)\)/.exec(
            cmake,
        );
    if (!standard || !options)
        throw new Error(
            "native/CMakeLists.txt no longer spells bblite_core's standard and compiler options as the fixture harness reads them.",
        );
    const shared = [
        `/std:c++${standard[1]}`,
        ...options[1]!.split(/\s+/),
        "/MD",
    ];
    productOptions = {
        msvc: [...shared, ...options[2]!.split(/\s+/)],
        clang: [...shared, ...options[3]!.split(/\s+/)],
        posix: [`-std=c++${standard[1]}`, ...options[4]!.split(/\s+/)],
    };
    return productOptions;
}

/** The same product-owned options for direct or CMake-based POSIX fixtures. */
export function nativePosixFixtureOptions(): readonly string[] {
    return productCompileOptions().posix;
}

/**
 * Flags that restate or override what the harness owns: the product's
 * language, warning, exception, runtime and object options, the float model
 * and source charset, and the external-header rules.
 */
const ownedFlag =
    /^[/-](?:nologo|std:|[wW]|permissive|Zc:|EH|M[DT]d?$|bigobj$|fp:|utf-8$|(?:source|execution)-charset|external:(?:W|env)|clang:-W)/;

/** `bblite_core`'s include folder and the dependency headers. */
const productIncludes = [
    resolve("native/include"),
    join(nativeFixtureVcpkgRoot, "include"),
] as const;
const productIncludeKeys = new Set(
    productIncludes.map((path) => path.toLowerCase()),
);

function isClangCl(tools: WindowsBuildTools): boolean {
    return /clang-cl(?:\.exe)?$/i.test(tools.compiler);
}

/** A command compiles when it names a source; otherwise it only links. */
const sourceArgument = /\.(?:c|cc|cpp|cxx|mm)$|^[/-]T[pc]/i;

/**
 * A compile's flags as the product build would give them: its options, the
 * fixture's feature macros as headers, the build options it leaves unset,
 * the fixture's own include folders ahead of the product's, third-party
 * headers external, and an undefined name in a `#if` an error.
 */
export function nativeFixtureArguments(
    tools: WindowsBuildTools,
    arguments_: readonly string[],
): readonly string[] {
    const linkAt = arguments_.indexOf("/link");
    const compile = linkAt < 0 ? arguments_ : arguments_.slice(0, linkAt);
    const owned = compile.find((argument) => ownedFlag.test(argument));
    if (owned !== undefined)
        throw new Error(`The fixture harness owns '${owned}'.`);
    if (!compile.some((argument) => sourceArgument.test(argument)))
        return arguments_;
    const tableMacros = new Set(featureMacros.map((row) => row.macro));
    const overrides = new Map<string, boolean>();
    const defined = new Map<string, string | undefined>();
    const rest: string[] = [];
    for (let index = 0; index < compile.length; ++index) {
        const argument = compile[index]!;
        const definition = /^[/-]D(\w*)(?:=(.*))?$/.exec(argument);
        if (definition) {
            const [spelled, value] = definition[1]
                ? [definition[1], definition[2]]
                : (
                      /^(\w+)(?:=(.*))?$/.exec(compile[index + 1] ?? "") ?? []
                  ).slice(1, 3);
            if (spelled && tableMacros.has(spelled)) {
                if (value !== undefined && value !== "0" && value !== "1")
                    throw new Error(`${spelled} is 0 or 1, not '${value}'.`);
                overrides.set(spelled, value !== "0");
                if (!definition[1]) ++index;
                continue;
            }
            if (spelled) defined.set(spelled, value);
        }
        const include = /^[/-](?:external:)?I(.*)$/.exec(argument);
        const path = include && (include[1] || compile[index + 1]);
        if (path) {
            if (productIncludeKeys.has(resolve(path).toLowerCase()))
                throw new Error(`The fixture harness owns '${path}'.`);
            if (isThirdPartyInclude(path)) {
                rest.push(`/external:I${path}`);
                if (!include[1]) ++index;
                continue;
            }
        }
        rest.push(argument);
    }
    const compileOnly = compile.some((argument) =>
        /^[/-](?:c|Zs)$/.test(argument),
    );
    const linksYyjson = arguments_.some((argument) =>
        /(?:^|[\\/])yyjson\.lib$/i.test(argument),
    );
    const extraLibs: string[] = [];
    if (!compileOnly) {
        if (
            !linksYyjson &&
            defined.has("BBLITE_HAS_YYJSON") &&
            defined.get("BBLITE_HAS_YYJSON") !== "0"
        ) {
            const yyjsonLib = join(nativeFixtureVcpkgRoot, "lib/yyjson.lib");
            if (existsSync(yyjsonLib)) extraLibs.push(yyjsonLib);
        }
    }
    const clang = isClangCl(tools);
    const product = productCompileOptions();
    const macroFolder = fixtureMacroFolder(overrides);
    // A target's own include folders come before its dependencies' (CMake).
    return [
        ...(clang ? product.clang : product.msvc),
        `/I${macroFolder}`,
        `/FI${join(macroFolder, fixtureMacroPrelude)}`,
        ...[...nativeFixtureBuildOptions]
            .filter(([name]) => !defined.has(name))
            .map(([name, value]) => {
                if (name === "BBLITE_HAS_YYJSON" && linksYyjson)
                    return `/D${name}=1`;
                return `/D${name}=${value}`;
            }),
        ...(clang ? ["/DBT_USE_SSE", "/DBT_NO_SIMD_OPERATOR_OVERLOADS"] : []),
        ...rest,
        `/I${productIncludes[0]}`,
        `/external:I${productIncludes[1]}`,
        ...extraLibs,
        ...arguments_.slice(compile.length),
    ];
}

/** A fixture compiler command: the harness's arguments, without the banner. */
function fixtureCommand(
    tools: WindowsBuildTools,
    arguments_: readonly string[],
): readonly string[] {
    return ["/nologo", ...nativeFixtureArguments(tools, arguments_)];
}

/**
 * Runs the fixture compiler, or `compile` in its place, reusing a stored
 * build whose command and every input it read are unchanged
 * (`native-fixture-cache.ts`). `BBLITE_FIXTURE_CACHE=0` always compiles.
 */
export function runNativeFixtureCompiler(
    tools: WindowsBuildTools,
    arguments_: readonly string[],
    compile?: FixtureCompile,
): void {
    runFixtureCompiler(
        tools.compiler,
        tools.environment,
        fixtureCommand(tools, arguments_),
        resolve("."),
        compile,
    );
}

/**
 * Generated programs' precompiled preambles: each test process's own, in
 * `<pid>/`, removed when it exits, as Clang records the absolute path and
 * time of every header in one. A process killed first leaves its folder,
 * which the next one removes.
 */
const preambleRoot = resolve("artifacts/native-fixture-pch");
let processPreambleFolder: string | undefined;

function preambleFolder(): string {
    if (processPreambleFolder) return processPreambleFolder;
    for (const entry of existsSync(preambleRoot)
        ? readdirSync(preambleRoot)
        : [])
        if (/^\d+$/.test(entry) && !processRuns(Number(entry)))
            rmSync(join(preambleRoot, entry), {
                recursive: true,
                force: true,
            });
    const folder = join(preambleRoot, String(process.pid));
    mkdirSync(folder, { recursive: true });
    process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
    return (processPreambleFolder = folder);
}

function processRuns(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

interface SpawnCapturedResult {
    readonly status: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly stdout: string;
    readonly stderr: string;
    readonly error?: Error;
}

/**
 * Spawns `command` without blocking the event loop and collects stdout and
 * stderr. On timeout the child is killed and reported as an ETIMEDOUT signal
 * failure so callers see the same shape `spawnSync` produces.
 */
function spawnCaptured(
    command: string,
    args: readonly string[],
    options: {
        cwd?: string;
        env?: NodeJS.ProcessEnv;
        timeoutMs?: number;
    } = {},
): Promise<SpawnCapturedResult> {
    return new Promise((resolve_) => {
        const child = spawn(command, args, {
            cwd: options.cwd,
            env: options.env,
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
        });
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        let settled = false;
        let timedOut = false;
        const finish = (result: SpawnCapturedResult): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve_(result);
        };
        const timeout =
            options.timeoutMs !== undefined && options.timeoutMs > 0
                ? setTimeout(() => {
                      timedOut = true;
                      child.stdout.destroy();
                      child.stderr.destroy();
                      child.kill();
                  }, options.timeoutMs)
                : undefined;
        child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
        child.on("error", (error) => {
            finish({
                status: null,
                signal: null,
                stdout: Buffer.concat(stdoutChunks).toString("utf8"),
                stderr: Buffer.concat(stderrChunks).toString("utf8"),
                error,
            });
        });
        child.on("close", (status, signal) => {
            const stdout = Buffer.concat(stdoutChunks).toString("utf8");
            const stderr = Buffer.concat(stderrChunks).toString("utf8");
            finish({
                status: timedOut ? null : status,
                signal: timedOut ? (signal ?? "SIGTERM") : signal,
                stdout,
                stderr,
                ...(timedOut
                    ? {
                          error: new Error(
                              `spawn ${command} ETIMEDOUT (${options.timeoutMs} ms)`,
                          ),
                      }
                    : {}),
            });
        });
    });
}

/** Async counterpart to `runCompiler` with the same diagnostic error format. */
async function runCompilerAsync(
    compiler: string,
    environment: NodeJS.ProcessEnv,
    args: readonly string[],
    cwd: string,
    reportsIncludes: boolean,
): Promise<string> {
    const result = await spawnCaptured(
        compiler,
        reportsIncludes ? ["/showIncludes", ...args] : args,
        {
            cwd,
            env: reportsIncludes
                ? { ...environment, VSLANG: "1033" }
                : environment,
        },
    );
    if (result.error === undefined && result.status === 0) return result.stdout;
    const reason =
        result.error?.message ??
        `Command failed: ${compiler} (${result.status === null ? `signal ${result.signal ?? "none"}` : `exit ${result.status}`})`;
    throw new Error(
        `${reason}\n${includeNotes(result.stdout).rest}\n${result.stderr}`,
        result.error ? { cause: result.error } : undefined,
    );
}

/** Async counterpart to `execFileSync` returning stdout on status 0. */
async function execFileCapturedAsync(
    command: string,
    args: readonly string[],
): Promise<string> {
    const result = await spawnCaptured(command, args);
    if (result.error === undefined && result.status === 0) return result.stdout;
    throw new Error(
        `${command} failed (${result.status ?? result.signal ?? "error"}): ${result.error?.message ?? result.stderr}`,
        result.error ? { cause: result.error } : undefined,
    );
}

type AsyncFixtureCompile = (
    reportsIncludes: boolean,
) => Promise<readonly string[]>;

async function runNativeFixtureCompilerAsync(
    tools: WindowsBuildTools,
    arguments_: readonly string[],
    compile?: AsyncFixtureCompile,
): Promise<void> {
    const cwd = resolve(".");
    const command = fixtureCommand(tools, arguments_);
    const plan =
        process.env.BBLITE_FIXTURE_CACHE === "0"
            ? undefined
            : fixtureCompilePlan(command, cwd);
    const cache = plan ? sharedFixtureBuildCache(cwd) : undefined;
    const key =
        plan && cache?.commandKey(tools.compiler, tools.environment, plan);
    if (plan && key && cache!.restore(key, plan)) return;
    const reportsIncludes = key !== undefined && plan!.sources.length > 0;
    const includes = compile
        ? await compile(reportsIncludes)
        : includeNotes(
              await runCompilerAsync(
                  tools.compiler,
                  tools.environment,
                  command,
                  cwd,
                  reportsIncludes,
              ),
          ).includes;
    if (!plan || !key) return;
    if (!reportsIncludes || includes.length > 0) {
        cache!.store(key, plan, includes);
    }
}

/** A generated program's precompiled preamble, and what this process learned of it. */
interface PrecompiledPreamble {
    readonly path: string;
    /** The program's own flags, which every unit reading the header shares. */
    readonly flags: readonly string[];
    /** The command building the header. */
    readonly command: readonly string[];
    /** The headers its build read, with their size and time then. */
    headers?: readonly (readonly [
        path: string,
        size: number,
        mtimeMs: number,
    ])[];
    /** In-flight async preamble build, deduplicated across concurrent callers. */
    building?: Promise<readonly string[]>;
    /** Classes programs throw that it declares, by type descriptor, spelled. */
    readonly declared: Map<string, string>;
    /** Classes programs throw that it does not declare: their own. */
    readonly undeclared: Set<string>;
    /** In-flight async declaration probes keyed by C++ spelling. */
    readonly checking: Map<string, Promise<boolean>>;
}

const preambles = new Map<string, PrecompiledPreamble>();

function digest(text: string): string {
    return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/**
 * The precompiled header of a generated program's preamble, its leading
 * `#include <...>` lines, under its flags: parsing them is most of a
 * program's compile. Undefined when the program has none, or when its flags
 * name another source, which the header would reach too.
 */
function precompiledPreamble(
    tools: WindowsBuildTools,
    flags: readonly string[],
    cpp: string,
): PrecompiledPreamble | undefined {
    if (!isClangCl(tools))
        throw new Error(
            `Generated programs compile with clang-cl, not ${tools.compiler}.`,
        );
    if (flags.some((flag) => sourceArgument.test(flag))) return undefined;
    const includes: string[] = [];
    for (const line of cpp.split("\n").map((text) => text.trimEnd())) {
        if (/^#include <[^>]+>$/.test(line)) includes.push(line);
        else if (line !== "" && !line.startsWith("//")) break;
    }
    if (includes.length === 0) return undefined;
    const text = includes.map((line) => `${line}\n`).join("");
    const name = digest([...flags, text].join("\n"));
    const folder = preambleFolder();
    const path = join(folder, `${name}.pch`);
    const known = preambles.get(path);
    if (known) return known;
    const source = join(folder, `${name}.cpp`);
    writeFileSync(source, text);
    const preamble: PrecompiledPreamble = {
        path,
        flags,
        command: fixtureCommand(tools, [
            ...flags,
            "/c",
            "-Xclang",
            "-emit-pch",
            // As the product's shared PCH does (native-header-cache.cmake).
            "-Xclang",
            "-fpch-instantiate-templates",
            `/Fo${path}`,
            source,
        ]),
        declared: new Map(),
        undeclared: new Set(),
        checking: new Map(),
    };
    preambles.set(path, preamble);
    return preamble;
}

function unchangedPreambleHeaders(
    preamble: PrecompiledPreamble,
): readonly string[] | undefined {
    const unchanged = preamble.headers?.every(([path, size, mtimeMs]) => {
        const stat = statSync(path, { throwIfNoEntry: false });
        return stat?.size === size && stat.mtimeMs === mtimeMs;
    });
    return preamble.headers && unchanged
        ? preamble.headers.map(([path]) => path)
        : undefined;
}

function recordBuiltPreamble(
    preamble: PrecompiledPreamble,
    output: string,
): readonly string[] {
    const headers = [
        ...new Set(
            includeNotes(output).includes.map((include) => resolve(include)),
        ),
    ];
    preamble.headers = headers.map((path) => {
        const stat = statSync(path);
        return [path, stat.size, stat.mtimeMs] as const;
    });
    preamble.declared.clear();
    preamble.undeclared.clear();
    preamble.checking.clear();
    return headers;
}

/**
 * Builds `preamble` unless its headers kept the size and time they had
 * when this process built it, which Clang requires; returns them.
 */
function builtPreamble(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
): readonly string[] {
    return (
        unchangedPreambleHeaders(preamble) ??
        recordBuiltPreamble(
            preamble,
            runCompiler(
                tools.compiler,
                tools.environment,
                preamble.command,
                resolve("."),
                true,
            ),
        )
    );
}

/** Async counterpart to `builtPreamble`, deduplicating concurrent builds. */
async function builtPreambleAsync(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
): Promise<readonly string[]> {
    const unchanged = unchangedPreambleHeaders(preamble);
    if (unchanged) return unchanged;
    if (preamble.building) return preamble.building;
    const build = (async (): Promise<readonly string[]> => {
        const output = await runCompilerAsync(
            tools.compiler,
            tools.environment,
            preamble.command,
            resolve("."),
            true,
        );
        return recordBuiltPreamble(preamble, output);
    })();
    preamble.building = build;
    try {
        return await build;
    } finally {
        if (preamble.building === build) delete preamble.building;
    }
}

function readingPreamble(preamble: PrecompiledPreamble): string[] {
    return ["-Xclang", "-include-pch", "-Xclang", preamble.path];
}

/**
 * The header a unit reading `preamble` includes first: a throw of each
 * class it declares that programs throw. Clang names a thrown class's copy
 * constructor in its catchable type only while it checks a throw of that
 * class in the unit, never through a precompiled header
 * (`pch-exception-copies.test.ts`); without one, exceptions copied by
 * `std::current_exception` and `std::rethrow_exception` lose their copy
 * constructors. The functions are inline and never called.
 */
function exceptionRecord(preamble: PrecompiledPreamble): string {
    const text = [...preamble.declared.values()]
        .sort()
        .map(
            (spelled, index) =>
                `inline void bblite_fixture_thrown_${index}(const ${spelled}& value) { throw value; }\n`,
        )
        .join("");
    const path = join(dirname(preamble.path), `${digest(text)}.hpp`);
    if (!existsSync(path)) writeFileSync(path, text);
    return path;
}

function llvmNmCommand(
    tools: WindowsBuildTools,
    object: string,
): { command: string; args: readonly string[] } {
    return {
        command: join(dirname(tools.compiler), "llvm-nm.exe"),
        args: ["--defined-only", "--just-symbol-name", object],
    };
}

function parseThrownClasses(symbols: string): string[] {
    return [
        ...new Set(
            symbols
                .split(/\r?\n/)
                .flatMap(
                    (symbol) =>
                        /^_TI[CVU]*\d+(\?A[UV].+)$/.exec(symbol)?.[1] ?? [],
                ),
        ),
    ];
}

/**
 * The classes `object` throws, by type descriptor (`?AV<name>@@`): their
 * throw information symbols, `_TI<qualifiers><count><type>`.
 */
function thrownClasses(tools: WindowsBuildTools, object: string): string[] {
    const { command, args } = llvmNmCommand(tools, object);
    return parseThrownClasses(
        execFileSync(command, args, {
            encoding: "utf8",
            windowsHide: true,
            maxBuffer: 512 * 1024 * 1024,
        }),
    );
}

async function thrownClassesAsync(
    tools: WindowsBuildTools,
    object: string,
): Promise<string[]> {
    const { command, args } = llvmNmCommand(tools, object);
    return parseThrownClasses(await execFileCapturedAsync(command, args));
}

function undnameCommand(
    tools: WindowsBuildTools,
    descriptors: readonly string[],
): { command: string; args: readonly string[] } {
    const undname = findExecutable("undname", {
        environment: tools.environment,
    });
    if (!undname)
        throw new Error(
            "MSVC's undname.exe names the classes generated programs throw through a precompiled preamble; it is not on the build tools' PATH.",
        );
    return {
        command: undname,
        args: descriptors.map((descriptor) => `??_R0${descriptor}@8`),
    };
}

function parseClassSpellings(
    descriptors: readonly string[],
    output: string,
): string[] {
    const spelled = [
        ...output.matchAll(/^is :- "(.+) `RTTI Type Descriptor'"\r?$/gm),
    ].map((match) => match[1]!);
    if (spelled.length !== descriptors.length)
        throw new Error(
            `undname did not name ${descriptors.join(", ")}:\n${output}`,
        );
    return spelled;
}

/** Each type descriptor's class as C++ spells it, by MSVC's undecorator. */
function classSpellings(
    tools: WindowsBuildTools,
    descriptors: readonly string[],
): string[] {
    const { command, args } = undnameCommand(tools, descriptors);
    return parseClassSpellings(
        descriptors,
        execFileSync(command, args, { encoding: "utf8", windowsHide: true }),
    );
}

const classSpellingPromises = new Map<string, Promise<string>>();

async function classSpellingsAsync(
    tools: WindowsBuildTools,
    descriptors: readonly string[],
): Promise<string[]> {
    const missing = [
        ...new Set(
            descriptors.filter(
                (descriptor) => !classSpellingPromises.has(descriptor),
            ),
        ),
    ];
    if (missing.length > 0) {
        const { command, args } = undnameCommand(tools, missing);
        const batch = execFileCapturedAsync(command, args).then((output) =>
            parseClassSpellings(missing, output),
        );
        missing.forEach((descriptor, index) => {
            const entry = batch.then(
                (spelled) => spelled[index]!,
                (error: unknown) => {
                    if (classSpellingPromises.get(descriptor) === entry) {
                        classSpellingPromises.delete(descriptor);
                    }
                    throw error;
                },
            );
            classSpellingPromises.set(descriptor, entry);
        });
    }
    return Promise.all(
        descriptors.map((descriptor) => classSpellingPromises.get(descriptor)!),
    );
}

function prepareDeclaresClass(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
    spelled: string,
): readonly string[] {
    if (spelled.includes("`"))
        throw new Error(
            `A generated program throws ${spelled}, which no unit can name to record its copy constructor.`,
        );
    const source = join(
        dirname(preamble.path),
        `declares-${digest(spelled)}.cpp`,
    );
    if (!existsSync(source))
        writeFileSync(
            source,
            `inline void bblite_fixture_thrown(const ${spelled}& value) { throw value; }\n`,
        );
    return [
        ...readingPreamble(preamble),
        ...fixtureCommand(tools, [...preamble.flags, "/Zs", source]),
    ];
}

function classifyDeclaresClassError(error: unknown, spelled: string): false {
    const errors = (error as Error).message
        .split(/\r?\n/)
        .filter((line) => /\berror:/.test(line));
    if (
        errors.length > 0 &&
        errors.every((line) =>
            /\berror: (?:use of undeclared identifier|unknown type name|no (?:type|class|struct|member) named) /.test(
                line,
            ),
        )
    )
        return false;
    throw new Error(
        `Cannot tell whether a generated program's precompiled preamble declares ${spelled}, which the program throws.`,
        { cause: error },
    );
}

/**
 * Whether `preamble` declares `spelled`: a unit reading only it checks a
 * throw of the class. A class it does not name is the program's own.
 */
function declaresClass(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
    spelled: string,
): boolean {
    const args = prepareDeclaresClass(tools, preamble, spelled);
    try {
        runCompiler(
            tools.compiler,
            tools.environment,
            args,
            resolve("."),
            false,
        );
        return true;
    } catch (error) {
        return classifyDeclaresClassError(error, spelled);
    }
}

function declaresClassAsync(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
    spelled: string,
): Promise<boolean> {
    const existing = preamble.checking.get(spelled);
    if (existing) return existing;
    const args = prepareDeclaresClass(tools, preamble, spelled);
    const probe = runCompilerAsync(
        tools.compiler,
        tools.environment,
        args,
        resolve("."),
        false,
    ).then(
        () => true,
        (error: unknown) => {
            try {
                return classifyDeclaresClassError(error, spelled);
            } catch (classified) {
                preamble.checking.delete(spelled);
                throw classified;
            }
        },
    );
    preamble.checking.set(spelled, probe);
    return probe;
}

function preambleCompileArguments(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
    record: string,
    arguments_: readonly string[],
): readonly string[] {
    return [
        ...readingPreamble(preamble),
        `/FI${record}`,
        ...fixtureCommand(tools, arguments_),
    ];
}

function filterPreambleIncludes(
    headers: readonly string[],
    output: string,
    record: string,
): readonly string[] {
    // The record is this process's; the preamble's headers are the build's.
    return [
        ...headers,
        ...includeNotes(output).includes.filter(
            (include) =>
                resolve(include).toLowerCase() !== record.toLowerCase(),
        ),
    ];
}

/**
 * Compiles `arguments_`, whose object is `object`, reading `preamble`
 * and its exception record. A compile throwing a class this process has not
 * met records it when the preamble declares it, and compiles again.
 */
function compileReadingPreamble(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
    arguments_: readonly string[],
    object: string,
): FixtureCompile {
    return (reportsIncludes) => {
        const headers = builtPreamble(tools, preamble);
        for (;;) {
            const record = exceptionRecord(preamble);
            const output = runCompiler(
                tools.compiler,
                tools.environment,
                preambleCompileArguments(tools, preamble, record, arguments_),
                resolve("."),
                reportsIncludes,
            );
            const met = thrownClasses(tools, object).filter(
                (descriptor) =>
                    !preamble.declared.has(descriptor) &&
                    !preamble.undeclared.has(descriptor),
            );
            const spellings = met.length ? classSpellings(tools, met) : [];
            let recorded = false;
            met.forEach((descriptor, index) => {
                const spelled = spellings[index]!;
                if (declaresClass(tools, preamble, spelled)) {
                    preamble.declared.set(descriptor, spelled);
                    recorded = true;
                } else preamble.undeclared.add(descriptor);
            });
            if (recorded) continue;
            return filterPreambleIncludes(headers, output, record);
        }
    };
}

function compileReadingPreambleAsync(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
    arguments_: readonly string[],
    object: string,
): AsyncFixtureCompile {
    return async (reportsIncludes) => {
        const headers = await builtPreambleAsync(tools, preamble);
        for (;;) {
            const declaredBefore = new Set(preamble.declared.keys());
            const record = exceptionRecord(preamble);
            const output = await runCompilerAsync(
                tools.compiler,
                tools.environment,
                preambleCompileArguments(tools, preamble, record, arguments_),
                resolve("."),
                reportsIncludes,
            );
            const thrown = await thrownClassesAsync(tools, object);
            const unknown = thrown.filter(
                (descriptor) =>
                    !preamble.declared.has(descriptor) &&
                    !preamble.undeclared.has(descriptor),
            );
            if (unknown.length > 0) {
                const spellings = await classSpellingsAsync(tools, unknown);
                await Promise.all(
                    unknown.map(async (descriptor, index) => {
                        const spelled = spellings[index]!;
                        if (
                            await declaresClassAsync(tools, preamble, spelled)
                        ) {
                            preamble.declared.set(descriptor, spelled);
                        } else preamble.undeclared.add(descriptor);
                    }),
                );
            }
            if (
                thrown.some(
                    (descriptor) =>
                        preamble.declared.has(descriptor) &&
                        !declaredBefore.has(descriptor),
                )
            )
                continue;
            return filterPreambleIncludes(headers, output, record);
        }
    };
}

interface ExecutableRunOptions {
    cwd?: string;
    args?: readonly string[];
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    /** Receives what a run that succeeds wrote to stderr. */
    onStderr?: (text: string) => void;
}

function checkExecutableResult(
    executable: string,
    result: SpawnCapturedResult,
): string {
    if (result.error === undefined && result.status === 0) return result.stdout;
    const status =
        result.status === null
            ? `signal ${result.signal ?? "none"}`
            : `exit ${result.status} (0x${(result.status >>> 0).toString(16).toUpperCase()})`;
    throw new Error(
        [
            `${executable} failed: ${status}${result.error ? `, ${result.error.message}` : ""}`,
            `stderr:\n${result.stderr || "(empty)"}`,
            `stdout:\n${result.stdout || "(empty)"}`,
        ].join("\n"),
    );
}

/**
 * Runs a fixture executable and returns its stdout. A nonzero exit, a
 * signal or a timeout throws with the exit code (NTSTATUS in hex: a crash
 * prints nothing itself), stderr and stdout, so a failure is diagnosable.
 */
export function runFixtureExecutable(
    executable: string,
    options: ExecutableRunOptions = {},
): string {
    const result = spawnSync(executable, options.args ?? [], {
        cwd: options.cwd,
        env: options.env,
        encoding: "utf8",
        windowsHide: true,
        timeout: options.timeoutMs ?? 0,
        maxBuffer: 64 * 1024 * 1024,
    });
    const stdout = checkExecutableResult(executable, {
        status: result.status,
        signal: result.signal,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        ...(result.error ? { error: result.error } : {}),
    });
    options.onStderr?.(result.stderr ?? "");
    return stdout;
}

async function runFixtureExecutableAsync(
    executable: string,
    options: ExecutableRunOptions = {},
): Promise<string> {
    return checkExecutableResult(
        executable,
        await spawnCaptured(executable, options.args ?? [], {
            ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
            ...(options.env !== undefined ? { env: options.env } : {}),
            ...(options.timeoutMs !== undefined
                ? { timeoutMs: options.timeoutMs }
                : {}),
        }),
    );
}

/**
 * Compiles one unit to an object in `output`, cached on its own: a fixture's
 * edit does not recompile the PAL units it links, and fixtures with the same
 * `flags` share them.
 */
function compileUnit(
    tools: WindowsBuildTools,
    output: string,
    source: string,
    flags: readonly string[],
): string {
    runNativeFixtureCompiler(tools, [...flags, "/c", source, `/Fo:${output}/`]);
    return join(output, `${basename(source, ".cpp")}.obj`);
}

/**
 * Compiles a LabSound fixture in `output` (its `source`, any further
 * `sources`, and with `webPlatform` the web platform seam's units) against
 * the pinned LabSound and SDL, then runs it there on SDL's dummy audio
 * driver, with live capture off unless `env` sets it. Returns its stdout.
 */
export function runLabSoundFixture(options: {
    output: string;
    source: string;
    flags?: readonly string[];
    sources?: readonly string[];
    webPlatform?: boolean;
    args?: readonly string[];
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
}): string {
    const tools = optionalNativeFixtureTools();
    const labSound = nativeFixtureLibrary("labsound");
    if (!tools || !labSound)
        throw new Error(
            "A LabSound fixture needs the native compiler and LabSound.",
        );
    const executable = join(options.output, "check.exe");
    const flags = [
        "/O2",
        ...(options.flags ?? []),
        "/I",
        "native/src",
        `/external:I${join(labSound, "include")}`,
    ];
    const fixture = readFileSync(options.source, "utf8");
    const objects = [
        options.source,
        ...audioLabSoundSiblingSources.filter(
            (source) => !fixture.includes(`#include "${basename(source)}"`),
        ),
        ...(options.sources ?? []),
        ...(options.webPlatform
            ? [
                  "native/src/pal_web_platform.cpp",
                  "native/src/pal_http.cpp",
                  "native/src/pal.cpp",
              ]
            : []),
    ].map((source) =>
        compileUnit(
            tools,
            options.output,
            source,
            // Only the fixture includes what its test generates.
            source === options.source
                ? ["/I", options.output, ...flags]
                : flags,
        ),
    );
    runNativeFixtureCompiler(tools, [
        `/Fe:${executable}`,
        ...objects,
        "/link",
        `/LIBPATH:${join(nativeFixtureVcpkgRoot, "lib")}`,
        `/LIBPATH:${join(labSound, "lib")}`,
        "LabSound.lib",
        "libnyquist.lib",
        "SDL3.lib",
        ...(options.webPlatform ? ["winhttp.lib"] : []),
    ]);
    return runFixtureExecutable(executable, {
        cwd: options.output,
        args: options.args ?? [],
        timeoutMs: options.timeoutMs ?? 60000,
        env: {
            ...tools.environment,
            BBLITE_AUDIO_CAPTURE: "",
            ...options.env,
            SDL_AUDIODRIVER: "dummy",
            PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools.environment.PATH ?? ""}`,
        },
    });
}

/** Generated sources by file name, or all the features reach but some. */
type UpstreamSourceSelection =
    readonly string[] | { readonly except: readonly string[] };

/** The emitted units of the selected sources: the numbered parts of a split one go with it. */
function selectUpstreamUnits(
    emitted: readonly string[],
    selection: UpstreamSourceSelection,
): string[] {
    const sourceOf = (unit: string): string =>
        basename(unit).replace(/\.part\d+\.cpp$/, ".cpp");
    if ("except" in selection)
        return emitted.filter(
            (unit) => !selection.except.includes(sourceOf(unit)),
        );
    return selection.flatMap((source) => {
        const units = emitted.filter((unit) => sourceOf(unit) === source);
        assert.ok(units.length > 0, `the features emit no ${source}`);
        return units;
    });
}

export interface NativeFixtureOptions extends ExecutableRunOptions {
    /** One of several builds of a fixture, in `artifacts/<folder>/<variant>`. */
    variant?: string;
    flags?: readonly string[];
    /** C++ ahead of the fixture in its unit: pinned bodies, a program it drives. */
    prelude?: string;
    /** Generated files by path in the build's folder, its first include folder; a `.cpp` one is compiled. */
    files?: Readonly<Record<string, string>>;
    /** Features (and emit options beside the defaults) whose upstream tree the build's folder gets, and the sources of it to compile. */
    upstream?: {
        readonly features: readonly Feature[];
        readonly options?: Partial<UpstreamEmitOptions>;
        readonly sources?: UpstreamSourceSelection;
    };
    /** Include folders and units beside the fixture's own, from the repository's root. */
    includes?: readonly string[];
    sources?: readonly string[];
    /** Libraries of the development vcpkg by file name; a path, any other's. */
    libraries?: readonly string[];
}

/**
 * Compiles `test/fixtures/<fixture>.cpp` in `artifacts/<fixture>` against
 * the PAL's sources, then runs it with vcpkg's libraries on its path.
 * Returns its stdout.
 */
export function runNativeFixture(
    tools: WindowsBuildTools,
    fixture: string,
    options: NativeFixtureOptions = {},
): string {
    const output = writeFixtureHeaders(
        options.variant ? join(fixture, options.variant) : fixture,
        options.files ?? {},
    );
    const upstreamUnits = options.upstream
        ? selectUpstreamUnits(
              emitUpstreamGenerated(output, [...options.upstream.features], {
                  ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                  ...options.upstream.options,
              }),
              options.upstream.sources ?? [],
          )
        : [];
    const executable = join(output, "check.exe");
    let source = `test/fixtures/${fixture}.cpp`;
    if (options.prelude !== undefined) {
        const included = resolve(source).replaceAll("\\", "/");
        source = join(output, "prelude.cpp");
        writeFileSync(source, `${options.prelude}\n#include "${included}"\n`);
    }
    runNativeFixtureCompiler(tools, [
        ...(options.flags ?? []),
        `/Fo:${output}\\`,
        `/Fe:${executable}`,
        ...[
            output,
            ...(options.upstream
                ? ["upstream/include", "upstream/src"].map((path) =>
                      join(output, path),
                  )
                : []),
            "native/src",
            ...(options.includes ?? []),
        ].flatMap((path) => ["/I", path]),
        source,
        ...Object.keys(options.files ?? {})
            .filter((file) => file.endsWith(".cpp"))
            .map((file) => join(output, file)),
        ...upstreamUnits.map((unit) => join(output, unit)),
        ...(options.sources ?? []),
        "/link",
        `/LIBPATH:${join(nativeFixtureVcpkgRoot, "lib")}`,
        ...(options.libraries ?? []),
    ]);
    return runFixtureExecutable(executable, {
        timeoutMs: 60000,
        ...options,
        env: {
            ...tools.environment,
            ...options.env,
            PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${options.env?.PATH ?? tools.environment.PATH ?? ""}`,
        },
    });
}

/** `runNativeFixture` with the scene core `features` generate and the PAL units it calls. */
export function runSceneCoreFixture(
    tools: WindowsBuildTools,
    fixture: string,
    features: readonly Feature[],
    options: Omit<NativeFixtureOptions, "upstream" | "sources"> = {},
): string {
    return runNativeFixture(tools, fixture, {
        ...options,
        flags: ["/DSDL_STATIC_LIB", ...(options.flags ?? [])],
        // The engine factory's unit needs the platform layer.
        upstream: { features, sources: { except: ["engine.cpp"] } },
        sources: [
            "native/src/pal_gpu_shared.cpp",
            "native/src/pal_gpu_images.cpp",
        ],
    });
}

/**
 * Compiles `test/fixtures/<fixture>.cpp`, which needs no library and no unit
 * beside its own, in `artifacts/<fixture>`, and expects it to print `ok`.
 */
export function runHeaderFixture(
    tools: WindowsBuildTools,
    fixture: string,
    flags: readonly string[],
): void {
    const directory = resolve("artifacts", fixture);
    mkdirSync(directory, { recursive: true });
    const executable = resolve(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        ...flags,
        resolve(`test/fixtures/${fixture}.cpp`),
        `/Fo${directory}/`,
        `/Fe${executable}`,
    ]);
    const result = spawnSync(executable, {
        encoding: "utf8",
        timeout: 20000,
        env: tools.environment,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "ok");
}

/** `runNativeFixture` of `<name>-check.cpp`, which includes the Bullet PAL. */
export function runBulletFixture(
    tools: WindowsBuildTools,
    name: string,
    options: NativeFixtureOptions = {},
): string {
    return runNativeFixture(tools, `${name}-check`, {
        ...options,
        flags: ["/O2", ...(options.flags ?? [])],
        includes: [join(nativeFixtureVcpkgRoot, "include/bullet")],
        sources: physicsBulletSiblingSources,
        libraries: [
            "BulletDynamics.lib",
            "BulletCollision.lib",
            "LinearMath.lib",
        ],
    });
}

/**
 * `runBulletFixture` for a fixture that also includes the `physics.cpp`
 * `features` generate, with those features' physics macros.
 */
export function runGeneratedPhysicsFixture(
    tools: WindowsBuildTools,
    name: string,
    features: readonly Feature[],
    options: Omit<NativeFixtureOptions, "upstream"> = {},
): string {
    return runBulletFixture(tools, name, {
        ...options,
        flags: [
            ...featureMacroFlags(
                features.filter((feature) => feature.startsWith("physics:")),
            ),
            ...(options.flags ?? []),
        ],
        upstream: {
            features: ["core", "camera:free", "renderer:scene", ...features],
            sources: ["scene_core.cpp"],
        },
    });
}

/**
 * The IR test fixtures' observation of console calls: the runtime prints
 * them (`console_erased`), which a product build never does.
 */
export const OBSERVE_CONSOLE_FLAGS: readonly string[] = [
    "/DBBL_IR_OBSERVE_CONSOLE=1",
];

export interface GeneratedProgramOptions {
    flags?: readonly string[];
    timeoutMs?: number;
    expectedOutput?: string;
    /** Whether AddressSanitizer watches the run. */
    asan?: boolean;
}

interface PreparedGeneratedProgram {
    readonly executable: string;
    readonly object: string;
    readonly arguments_: readonly string[];
    readonly preamble: PrecompiledPreamble | undefined;
}

function prepareGeneratedProgram(
    tools: WindowsBuildTools,
    name: string,
    cpp: string,
    options: GeneratedProgramOptions,
): PreparedGeneratedProgram {
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    const source = join(directory, "check.cpp");
    const executable = join(directory, "check.exe");
    writeFileSync(source, cpp);
    const flags = [
        ...(options.flags ?? []),
        ...(options.asan ? ASAN_FLAGS : []),
    ];
    return {
        executable,
        object: join(directory, "check.obj"),
        arguments_: [
            ...flags,
            `/Fo:${directory}/`,
            `/Fe:${executable}`,
            source,
        ],
        preamble: precompiledPreamble(tools, flags, cpp),
    };
}

/** `cpp` with the platform's locale functions when its `features` reach them. */
export function withLocaleSupport(
    cpp: string,
    features: readonly string[],
): string {
    if (!features.includes("data:locale")) return cpp;
    const implementation = resolve("native/src/pal_locale.cpp").replaceAll(
        "\\",
        "/",
    );
    return `#include <bblite/pal_locale.hpp>\n${cpp}\n#pragma comment(lib, "icu.lib")\n#include "${implementation}"\n`;
}

export const ASAN_FLAGS: readonly string[] = ["-fsanitize=address"];

/** The folder of clang-cl's sanitizer runtime, which a program built with `ASAN_FLAGS` loads. */
export function asanRuntimeDirectory(tools: WindowsBuildTools): string {
    return runCaptured(
        tools.compiler,
        ["--print-runtime-dir"],
        "Find clang-cl's ASan runtime",
    ).trim();
}

/** The environment a fixture runs in: the libraries it loads on its `PATH`. */
export function fixtureRunEnvironment(
    ...directories: readonly string[]
): NodeJS.ProcessEnv {
    return {
        ...process.env,
        PATH: [
            ...directories,
            join(nativeFixtureVcpkgRoot, "bin"),
            process.env.PATH ?? "",
        ].join(delimiter),
    };
}

/**
 * Compiles one generated translation unit in `artifacts/<name>` with the
 * fixture's own `flags`, its preamble precompiled (`precompiledPreamble`),
 * and runs it: a failed assertion or an uncaught throw in the program fails
 * the caller. Returns what the program printed.
 */
export function runGeneratedProgram(
    tools: WindowsBuildTools,
    name: string,
    cpp: string,
    options: GeneratedProgramOptions = {},
): string {
    const { executable, object, arguments_, preamble } =
        prepareGeneratedProgram(tools, name, cpp, options);
    runNativeFixtureCompiler(
        tools,
        arguments_,
        preamble && compileReadingPreamble(tools, preamble, arguments_, object),
    );
    const output = runFixtureExecutable(executable, {
        env: fixtureRunEnvironment(
            ...(options.asan ? [asanRuntimeDirectory(tools)] : []),
        ),
        timeoutMs: options.timeoutMs ?? 0,
    });
    if (options.expectedOutput !== undefined)
        assert.equal(output, options.expectedOutput);
    return output;
}

/**
 * Async counterpart to `runGeneratedProgram` for concurrent native runners
 * (such as `tools/ir-corpus.mjs`): compiles and executes without blocking the
 * event loop, sharing the precompiled preamble and fixture build cache.
 */
export async function runGeneratedProgramAsync(
    tools: WindowsBuildTools,
    name: string,
    cpp: string,
    options: GeneratedProgramOptions = {},
): Promise<string> {
    const { executable, object, arguments_, preamble } =
        prepareGeneratedProgram(tools, name, cpp, options);
    await runNativeFixtureCompilerAsync(
        tools,
        arguments_,
        preamble &&
            compileReadingPreambleAsync(tools, preamble, arguments_, object),
    );
    const output = await runFixtureExecutableAsync(executable, {
        env: fixtureRunEnvironment(
            ...(options.asan ? [asanRuntimeDirectory(tools)] : []),
        ),
        timeoutMs: options.timeoutMs ?? 0,
    });
    if (options.expectedOutput !== undefined)
        assert.equal(output, options.expectedOutput);
    return output;
}

/**
 * Writes the headers a fixture includes from its generated folder,
 * `artifacts/<name>`, each by its path there; returns that folder.
 */
export function writeFixtureHeaders(
    name: string,
    headers: Readonly<Record<string, string>>,
): string {
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    for (const [file, text] of Object.entries(headers)) {
        const path = join(directory, file);
        // Suites that run at once share a folder: a file already right stays untouched.
        if (existsSync(path) && readFileSync(path, "utf8") === text) continue;
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
    }
    return directory;
}

/** The include flag of a fixture program whose `math:vec3` reaches the generated Vec3 header. */
export function pinnedVec3HeaderFlag(): string {
    return `/I${writeFixtureHeaders("native-fixture-vec3", {
        "bblite/upstream/pinned_vec3.hpp": pinnedVec3Header(
            new LoweringContext(),
        ),
    })}`;
}

/** The include flag of a fixture program whose native units read the pinned matrix headers. */
export function pinnedTransformHeadersFlag(): string {
    const context = new LoweringContext();
    return `/I${writeFixtureHeaders("native-fixture-transforms", {
        "bblite/upstream/pinned_matrix.hpp": pinnedMatrixHeader(context),
        "bblite/upstream/pinned_world_transform.hpp":
            pinnedWorldTransformHeader(context),
    })}`;
}

/**
 * The feature macros `features` turn on, as fixture flags, as a scene
 * build's macro headers define them; `macros`, when given, keeps only those.
 */
export function featureMacroFlags(
    features: readonly string[],
    macros?: readonly string[],
): string[] {
    return featureMacros
        .filter(
            (row) =>
                (macros === undefined || macros.includes(row.macro)) &&
                featureMacroValue(row, { features, imageCodecs: [] }),
        )
        .map((row) => `/D${row.macro}=1`);
}

/** The feature macros the IR runtime reads (`ir_runtime.hpp` includes their headers). */
const IR_RUNTIME_MACROS: readonly string[] = [
    "BBLITE_WEB_OBJECTS",
    "BBLITE_JSON_TO_JSON",
];

/**
 * A generated IR program's runtime macros its manifest's features reach,
 * as fixture flags: the HostObject slot where it holds a web platform
 * object (platform:web-objects), JSON.stringify's toJSON step
 * (data:json-to-json).
 */
export function irRuntimeMacroFlags(features: readonly string[]): string[] {
    return featureMacroFlags(features, IR_RUNTIME_MACROS);
}

/** The defines a program run in `headlessRealmHost` builds with. */
export const HEADLESS_REALM_FLAGS: readonly string[] = [
    "/DBBLITE_WORKERS=1",
    "/DBBLITE_HAS_UI=1",
];

export interface IrNativeBuildOptions {
    /** Flags beside the features' IR runtime macros: a realm's `HEADLESS_REALM_FLAGS`. */
    readonly flags?: readonly string[];
    /** What the upstream tree is emitted with; `DEFAULT_UPSTREAM_EMIT_OPTIONS` otherwise. */
    readonly emit?: UpstreamEmitOptions;
    /** Runs on the folder once its upstream tree is emitted, before the build. */
    readonly prepare?: (directory: string) => void;
}

/**
 * A generated IR program's C++ built natively (`/Zs`) in `artifacts/<name>`
 * against the upstream tree its features emit, with their IR runtime macros
 * and the options' flags, where a native compiler is available. Returns the
 * compiler and the folder, for a further build against the same tree.
 */
export function buildIrNative(
    t: TestContext,
    name: string,
    cpp: string,
    features: string[],
    options: IrNativeBuildOptions = {},
): { tools: WindowsBuildTools; directory: string } | undefined {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.diagnostic("Native compiler unavailable: the C++ is not built.");
        return undefined;
    }
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    emitUpstreamGenerated(directory, features, options.emit);
    options.prepare?.(directory);
    const file = resolve(directory, "main.cpp");
    writeFileSync(file, cpp);
    runNativeFixtureCompiler(tools, [
        ...new Set([
            ...(options.flags ?? []),
            ...irRuntimeMacroFlags(features),
        ]),
        "/Zs",
        "/I",
        resolve(directory, "upstream/include"),
        file,
    ]);
    return { tools, directory };
}

/**
 * An application realm on the native event loop, without a display; the
 * options are `windowApplicationHost`'s.
 */
export function headlessRealmHost(
    options: Parameters<typeof windowApplicationHost>[0] = {},
): string {
    return `
namespace bbl::pal {
Engine& window_document_engine() { static Engine engine; return engine; }
}
${windowApplicationHost(options)}
`;
}

/**
 * The window application a generated program's `main` runs in, as C++ to
 * append to it (test/fixtures/realm-application-fixture.hpp): `errors`
 * routes the window's error listeners through ApplicationErrors instead of
 * failing the run, `timeoutMs` closes a loop that does not finish, and
 * `devicePixelRatio` is the Window's.
 */
function windowApplicationHost(
    options: {
        errors?: boolean;
        timeoutMs?: number;
        devicePixelRatio?: number;
    } = {},
): string {
    return [
        ...(options.errors ? ["#define FIXTURE_APPLICATION_ERRORS"] : []),
        ...(options.devicePixelRatio === undefined
            ? []
            : [
                  `#define FIXTURE_DEVICE_PIXEL_RATIO ${options.devicePixelRatio}`,
              ]),
        ...(options.timeoutMs === undefined
            ? []
            : [`#define FIXTURE_APPLICATION_TIMEOUT_MS ${options.timeoutMs}`]),
        readFileSync("test/fixtures/realm-application-fixture.hpp", "utf8"),
    ].join("\n");
}

/** Preserve object paths when distinct source folders contain equal basenames. */
export function buildNativeFixture(
    tools: WindowsBuildTools,
    sources: readonly string[],
    executable: string,
    flags: readonly string[],
): void {
    const objects = sources.map((source) => {
        const object = `${source}.obj`;
        runNativeFixtureCompiler(tools, [
            ...flags,
            "/c",
            source,
            `/Fo${object}`,
        ]);
        return object;
    });
    runNativeFixtureCompiler(tools, [...objects, `/Fe${executable}`]);
}

export interface RmlUiFixtureOptions {
    imageDecoder?: boolean;
    includeDirectories?: readonly string[];
    /** Feature macros and build options beyond the harness defaults. */
    macros?: Readonly<Record<string, 0 | 1>>;
    /** Flags of the check's own unit, which the PAL units' cached builds leave out. */
    checkFlags?: readonly string[];
}

/**
 * Builds a retained-UI check, `fixtureSource`, in `artifacts/<name>` against
 * the pinned library and platform fonts. Returns the run of its executable,
 * which prints nothing, or undefined with `t` skipped where the build's
 * tools are missing.
 */
function buildRmlUiFixture(
    t: TestContext,
    name: string,
    fixtureSource: string,
    options: RmlUiFixtureOptions,
): ((...args: string[]) => void) | undefined {
    const tools = optionalNativeFixtureTools();
    const rml = nativeFixtureLibrary("rmlui");
    if (!tools || !rml) {
        t.skip("The native compiler and pinned RmlUi library are required.");
        return undefined;
    }
    const output = resolve("artifacts", name);
    mkdirSync(output, { recursive: true });
    const executable = join(output, "check.exe");
    const rmlFlags = [
        "/DRMLUI_STATIC_LIB",
        "/DRMLUI_SDL_VERSION_MAJOR=3",
        `/external:I${join(rml, "include")}`,
        `/external:I${join(rml, "Backends")}`,
    ];
    const compile = (source: string, flags: readonly string[]): string =>
        compileUnit(tools, output, source, ["/O2", ...flags]);
    const shared = [
        "native/src/pal_system_fonts.cpp",
        join(rml, "Backends/RmlUi_Platform_SDL.cpp"),
    ].map((source) => compile(source, rmlFlags));
    // The shared harnesses include the UI unit for their callers.
    const includesUiRml =
        /#include\s+"(?:pal_ui_rml\.cpp|(?:window-host|engine-realm)-fixture\.hpp|[^"]*ui-suite-fixture\.hpp)"/.test(
            readFileSync(fixtureSource, "utf8"),
        );
    const flags = [
        "/DBBLITE_HAS_UI=1",
        `/DBBLITE_HAS_IMAGE_DECODER=${options.imageDecoder ? 1 : 0}`,
        ...Object.entries(options.macros ?? {}).map(
            ([macro, value]) => `/D${macro}=${value}`,
        ),
        ...rmlFlags,
        "/I",
        "native/src",
        ...(options.includeDirectories ?? []).flatMap((path) => ["/I", path]),
    ];
    const objects = [
        fixtureSource,
        ...(includesUiRml ? uiRmlSiblingSources : []),
        ...(options.macros?.BBLITE_SEPARATE_RUNTIME_UNITS
            ? ["native/src/js_gc.cpp"]
            : []),
        // The UI unit links the image unit, as `ui:rml` does.
        "native/src/pal_image.cpp",
    ].map((source) =>
        compile(
            source,
            source === fixtureSource
                ? [...flags, ...(options.checkFlags ?? [])]
                : flags,
        ),
    );
    runNativeFixtureCompiler(tools, [
        `/Fe:${executable}`,
        ...objects,
        ...shared,
        "/link",
        join(rml, "lib/rmlui.lib"),
        join(nativeFixtureVcpkgRoot, "lib/freetype.lib"),
        join(nativeFixtureVcpkgRoot, "lib/lunasvg.lib"),
        join(nativeFixtureVcpkgRoot, "lib/SDL3.lib"),
        ...(options.imageDecoder
            ? [join(nativeFixtureVcpkgRoot, "lib/SDL3_image.lib")]
            : []),
        "dwrite.lib",
        "user32.lib",
    ]);
    const env = {
        ...tools.environment,
        PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools.environment.PATH ?? ""}`,
    };
    return (...args) =>
        assert.equal(runFixtureExecutable(executable, { args, env }), "");
}

/** Runs the retained-UI fixture `test/fixtures/<name>-check.cpp`. */
export function runRmlUiFixture(
    t: TestContext,
    name: string,
    options: RmlUiFixtureOptions = {},
): void {
    buildRmlUiFixture(t, name, `test/fixtures/${name}-check.cpp`, options)?.();
}

/** A fixture of a suite, with the program it runs, if any: its C++ and its manifest's features. */
export interface RmlUiSuiteFixture {
    readonly name: string;
    readonly program?: {
        readonly cpp: string;
        readonly features: readonly string[];
    };
}

/**
 * Builds the retained-UI fixtures `test/fixtures/<name>-check.cpp`, each on
 * `ui-suite-fixture.hpp`, in one executable, then runs each alone in a
 * subtest of its name; its files are in `artifacts/<name>`.
 */
export async function runRmlUiFixtures(
    t: TestContext,
    suite: string,
    fixtures: readonly RmlUiSuiteFixture[],
    options: RmlUiFixtureOptions = {},
): Promise<void> {
    const identifier = (name: string): string => name.replaceAll("-", "_");
    // A program's includes stay outside its namespace, which its own names need.
    const programs = fixtures.flatMap(({ name, program }) => {
        if (program === undefined) return [];
        const include = /^#include .*$/gm;
        return [
            ...(program.cpp.match(include) ?? []),
            `namespace ${identifier(name)}_program {`,
            program.cpp.replace(include, ""),
            "}",
        ];
    });
    const directory = resolve("artifacts", suite);
    mkdirSync(directory, { recursive: true });
    const source = join(directory, "check.cpp");
    writeFileSync(
        source,
        [
            '#include "../../test/fixtures/ui-suite-fixture.hpp"',
            ...programs,
            ...fixtures.map(
                ({ name }) =>
                    `#include "../../test/fixtures/${name}-check.cpp"`,
            ),
            "",
        ].join("\n"),
    );
    const run = buildRmlUiFixture(t, suite, source, {
        ...options,
        checkFlags: irRuntimeMacroFlags(
            fixtures.flatMap(({ program }) => program?.features ?? []),
        ),
    });
    if (!run) return;
    for (const { name } of fixtures)
        await t.test(name, () => run(identifier(name), `artifacts/${name}`));
}

/**
 * A local HTTP server a native fixture fetches from: `handler` answers each
 * request, and a response it `hold`s open is destroyed after the test, with
 * the server. Resolves to the server's base URL.
 */
export async function serveHttpFixture(
    t: TestContext,
    handler: (
        request: IncomingMessage,
        response: ServerResponse,
        hold: (open: ServerResponse) => void,
    ) => void,
): Promise<string> {
    const held: ServerResponse[] = [];
    const server = createServer((request, response) =>
        handler(request, response, (open) => held.push(open)),
    );
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => {
        for (const response of held) response.destroy();
        server.closeAllConnections();
        server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
}
