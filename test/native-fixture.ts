import assert from "node:assert/strict";
import { regexText } from "./regex.js";
import { execFileSync, spawnSync } from "node:child_process";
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
import { basename, dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";

import type { Feature } from "../src/compiler/types.js";
import {
    discoverDevelopmentTools,
    discoverWindowsBuildTools,
    findExecutable,
    type DevelopmentTools,
    type WindowsBuildTools,
} from "../src/development-tools.js";
import { artifactPatchState } from "../src/patch-inventory.js";
import {
    featureMacros,
    featureMacroValue,
    renderFeatureMacroHeaders,
    type FeatureMacroReach,
} from "../src/feature-macros.js";
import {
    emitUpstreamGenerated,
    type UpstreamEmitOptions,
} from "../src/upstream-lower.js";
import { developmentVcpkgInstall } from "../src/vcpkg-install.js";
import { sceneAggregateSources } from "../src/native-scene-sources.js";
import {
    includeNotes,
    runCompiler,
    runFixtureCompiler,
    type FixtureCompile,
} from "./native-fixture-cache.js";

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

/** Isolate a namespace-level record, including its member implementations. */
export function cppRecord(source: string, signature: string): string {
    const start = source.indexOf(signature);
    const end = source.indexOf("\n};", start);
    assert.ok(start >= 0 && end > start, signature);
    return source.slice(start, end + 3);
}

/** Isolate an emitted declaration for a CPU fixture without changing its body. */
export function cppFunction(source: string, signature: string): string {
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
    assert.fail(signature);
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
    ["BBLITE_HAS_SDL_GPU", "0"],
    ["BBLITE_HAS_DAWN", "0"],
    ["BBLITE_DAWN_DXC", "0"],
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
    const defined = new Set<string>();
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
            if (spelled) defined.add(spelled);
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
            .map(([name, value]) => `/D${name}=${value}`),
        ...(clang ? ["/DBT_USE_SSE", "/DBT_NO_SIMD_OPERATOR_OVERLOADS"] : []),
        ...rest,
        `/I${productIncludes[0]}`,
        `/external:I${productIncludes[1]}`,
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
    /** Classes programs throw that it declares, by type descriptor, spelled. */
    readonly declared: Map<string, string>;
    /** Classes programs throw that it does not declare: their own. */
    readonly undeclared: Set<string>;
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
    };
    preambles.set(path, preamble);
    return preamble;
}

/**
 * Builds `preamble` unless its headers kept the size and time they had
 * when this process built it, which Clang requires; returns them.
 */
function builtPreamble(
    tools: WindowsBuildTools,
    preamble: PrecompiledPreamble,
): readonly string[] {
    const unchanged = preamble.headers?.every(([path, size, mtimeMs]) => {
        const stat = statSync(path, { throwIfNoEntry: false });
        return stat?.size === size && stat.mtimeMs === mtimeMs;
    });
    if (preamble.headers && unchanged)
        return preamble.headers.map(([path]) => path);
    const headers = [
        ...new Set(
            includeNotes(
                runCompiler(
                    tools.compiler,
                    tools.environment,
                    preamble.command,
                    resolve("."),
                    true,
                ),
            ).includes.map((include) => resolve(include)),
        ),
    ];
    preamble.headers = headers.map((path) => {
        const stat = statSync(path);
        return [path, stat.size, stat.mtimeMs] as const;
    });
    preamble.declared.clear();
    preamble.undeclared.clear();
    return headers;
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

/**
 * The classes `object` throws, by type descriptor (`?AV<name>@@`): their
 * throw information symbols, `_TI<qualifiers><count><type>`.
 */
function thrownClasses(tools: WindowsBuildTools, object: string): string[] {
    const symbols = execFileSync(
        join(dirname(tools.compiler), "llvm-nm.exe"),
        ["--defined-only", "--just-symbol-name", object],
        { encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024 },
    );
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

/** Each type descriptor's class as C++ spells it, by MSVC's undecorator. */
function classSpellings(
    tools: WindowsBuildTools,
    descriptors: readonly string[],
): string[] {
    const undname = findExecutable("undname", {
        environment: tools.environment,
    });
    if (!undname)
        throw new Error(
            "MSVC's undname.exe names the classes generated programs throw through a precompiled preamble; it is not on the build tools' PATH.",
        );
    const output = execFileSync(
        undname,
        descriptors.map((descriptor) => `??_R0${descriptor}@8`),
        { encoding: "utf8", windowsHide: true },
    );
    const spelled = [
        ...output.matchAll(/^is :- "(.+) `RTTI Type Descriptor'"\r?$/gm),
    ].map((match) => match[1]!);
    if (spelled.length !== descriptors.length)
        throw new Error(
            `undname did not name ${descriptors.join(", ")}:\n${output}`,
        );
    return spelled;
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
    if (spelled.includes("`"))
        throw new Error(
            `A generated program throws ${spelled}, which no unit can name to record its copy constructor.`,
        );
    const source = join(
        dirname(preamble.path),
        `declares-${digest(spelled)}.cpp`,
    );
    writeFileSync(
        source,
        `inline void bblite_fixture_thrown(const ${spelled}& value) { throw value; }\n`,
    );
    try {
        runCompiler(
            tools.compiler,
            tools.environment,
            [
                ...readingPreamble(preamble),
                ...fixtureCommand(tools, [...preamble.flags, "/Zs", source]),
            ],
            resolve("."),
            false,
        );
        return true;
    } catch (error) {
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
                [
                    ...readingPreamble(preamble),
                    `/FI${record}`,
                    ...fixtureCommand(tools, arguments_),
                ],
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
            // The record is this process's; the preamble's headers are the build's.
            return [
                ...headers,
                ...includeNotes(output).includes.filter(
                    (include) =>
                        resolve(include).toLowerCase() !== record.toLowerCase(),
                ),
            ];
        }
    };
}

/**
 * Runs a fixture executable and returns its stdout. A nonzero exit, a
 * signal or a timeout throws with the exit code (NTSTATUS in hex: a crash
 * prints nothing itself), stderr and stdout, so a failure is diagnosable.
 */
export function runFixtureExecutable(
    executable: string,
    options: {
        cwd?: string;
        args?: readonly string[];
        env?: NodeJS.ProcessEnv;
        timeoutMs?: number;
    } = {},
): string {
    const result = spawnSync(executable, options.args ?? [], {
        cwd: options.cwd,
        env: options.env,
        encoding: "utf8",
        windowsHide: true,
        timeout: options.timeoutMs ?? 0,
        maxBuffer: 64 * 1024 * 1024,
    });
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
    runNativeFixtureCompiler(tools, [
        "/O2",
        ...(options.flags ?? []),
        `/Fo:${options.output}/`,
        `/Fe:${executable}`,
        "/I",
        "native/src",
        `/external:I${join(labSound, "include")}`,
        options.source,
        ...(options.sources ?? []),
        ...(options.webPlatform
            ? [
                  "native/src/pal_web_platform.cpp",
                  "native/src/pal_http.cpp",
                  "native/src/pal.cpp",
              ]
            : []),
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
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    const source = join(directory, "check.cpp"),
        executable = join(directory, "check.exe");
    writeFileSync(source, cpp);
    const flags = options.flags ?? [];
    const arguments_ = [
        ...flags,
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        source,
    ];
    const preamble = precompiledPreamble(tools, flags, cpp);
    runNativeFixtureCompiler(
        tools,
        arguments_,
        preamble &&
            compileReadingPreamble(
                tools,
                preamble,
                arguments_,
                join(directory, "check.obj"),
            ),
    );
    const output = runFixtureExecutable(executable, {
        timeoutMs: options.timeoutMs ?? 0,
    });
    if (options.expectedOutput !== undefined)
        assert.equal(output, options.expectedOutput);
    return output;
}

/**
 * Writes the headers a fixture includes from its generated folder,
 * `artifacts/<name>`, each by file name; returns that folder.
 */
export function writeFixtureHeaders(
    name: string,
    headers: Readonly<Record<string, string>>,
): string {
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    for (const [file, text] of Object.entries(headers))
        writeFileSync(join(directory, file), text);
    return directory;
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

/** Build a retained-UI fixture against the same pinned library and platform fonts. */
export function runRmlUiFixture(
    t: TestContext,
    name: string,
    options: {
        imageDecoder?: boolean;
        includeDirectories?: readonly string[];
        /** Feature macros and build options beyond the harness defaults. */
        macros?: Readonly<Record<string, 0 | 1>>;
    } = {},
): void {
    const tools = optionalNativeFixtureTools();
    const rml = nativeFixtureLibrary("rmlui");
    if (!tools || !rml) {
        t.skip("The native compiler and pinned RmlUi library are required.");
        return;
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
    // Units that read no fixture macro compile under one command, so every
    // RmlUi fixture after the first restores their objects from the cache.
    const shared = [
        "native/src/pal_system_fonts.cpp",
        join(rml, "Backends/RmlUi_Platform_SDL.cpp"),
    ].map((source) => {
        runNativeFixtureCompiler(tools, [
            "/O2",
            ...rmlFlags,
            "/c",
            source,
            `/Fo:${output}/`,
        ]);
        return join(output, `${basename(source, ".cpp")}.obj`);
    });
    runNativeFixtureCompiler(tools, [
        "/O2",
        "/DBBLITE_HAS_UI=1",
        `/DBBLITE_HAS_IMAGE_DECODER=${options.imageDecoder ? 1 : 0}`,
        ...Object.entries(options.macros ?? {}).map(
            ([macro, value]) => `/D${macro}=${value}`,
        ),
        ...rmlFlags,
        `/Fo:${output}/`,
        `/Fe:${executable}`,
        "/I",
        "native/src",
        ...(options.includeDirectories ?? []).flatMap((path) => ["/I", path]),
        `test/fixtures/${name}-check.cpp`,
        // The UI unit links the image unit, as `ui:rml` does.
        "native/src/pal_image.cpp",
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
    assert.equal(
        runFixtureExecutable(executable, {
            env: {
                ...tools.environment,
                PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools.environment.PATH ?? ""}`,
            },
        }),
        "",
    );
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
