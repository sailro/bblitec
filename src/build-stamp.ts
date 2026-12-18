// Build identity for a generated scene.
//
// The matrix is only trustworthy if the executable it measures was built
// from the inputs currently on disk. Three things determine what a run
// renders, and each is verified separately because each fails
// differently:
//
//   * the compiled inputs (generated C++, native sources and maintained
//     library patches) -- digested here and embedded in the executable, so a
//     binary built from older sources reports a different stamp;
//   * the deployed payload (the compiled renderers' shaders and the
//     assets copied beside the executable) -- compared file by file,
//     because a failed shader step leaves the previous binaries in place
//     next to a valid executable;
//   * the build configuration (the CMake cache values that select the
//     backend, generator and toolchain) -- read from the build directory
//     rather than embedded, so one generated tree can serve the release
//     build and a minimal-size build without either looking stale.
//
// The stamp deliberately covers the whole tracked native source set
// rather than the subset a configuration compiles: `BBLITE_BACKEND`
// drops a backend's translation units, and the same sources must digest
// identically whichever backends are compiled in.
import { createHash } from "node:crypto";
import {
    existsSync,
    readFileSync,
    readdirSync,
    rmSync,
    realpathSync,
    statSync,
} from "node:fs";
import { relative, resolve } from "node:path";
import { contentDigest, listFiles } from "./tooling/records.js";

/** The generated header the executable embeds. */
export const buildStampHeaderPath =
    "upstream/include/bblite/upstream/build_stamp.hpp";
/** The digest listing, kept beside the generated sources for diagnosis. */
export const buildStampInputsPath = "build-inputs.json";

export interface StampInput {
    path: string;
    sha256: string;
}

export interface BuildStamp {
    stamp: string;
    inputs: StampInput[];
}

function digest(bytes: Buffer): string {
    return createHash("sha256").update(bytes).digest("hex");
}

/** Every regular file under `root`, as `/`-separated relative paths. */
function relativeFiles(root: string): string[] {
    return listFiles(root).map((path) =>
        relative(root, path).replaceAll("\\", "/"),
    );
}

/**
 * Files under a generated scene directory that the executable compiles.
 * Shaders and assets are deployed rather than compiled, so they are
 * verified against the deployment instead of the binary; the stamp's own
 * outputs are excluded because they are derived from this list.
 */
function compiledGeneratedFiles(generatedDirectory: string): string[] {
    return (
        relativeFiles(generatedDirectory)
            .filter(
                (path) =>
                    path === "main.cpp" ||
                    path === "features.cmake" ||
                    ((path.startsWith("upstream/") ||
                        path.startsWith("sources/")) &&
                        /\.(cpp|hpp)$/.test(path)),
            )
            // The listing is not a compiled file, so the filter above already
            // leaves it out; `isGenerationOutput` in generation-stamp.ts names
            // the same pair when it decides what generation itself wrote.
            .filter((path) => path !== buildStampHeaderPath)
            .sort()
    );
}

function nativeBuildFiles(repositoryRoot: string): string[] {
    const nativeRoot = resolve(repositoryRoot, "native");
    return [
        "CMakeLists.txt",
        ...(existsSync(nativeRoot)
            ? readdirSync(nativeRoot).filter((name) => name.endsWith(".cmake"))
            : []),
    ];
}

/** Native inputs shared across configurations, including patch order and overlay sources. */
function nativeSourceFiles(repositoryRoot: string): string[] {
    const nativeRoot = resolve(repositoryRoot, "native");
    const tracked = nativeBuildFiles(repositoryRoot);
    for (const directory of [
        "src",
        "include",
        "patches",
        "vcpkg-overlay-ports",
    ]) {
        for (const path of relativeFiles(resolve(nativeRoot, directory))) {
            tracked.push(`${directory}/${path}`);
        }
    }
    return tracked.sort();
}

/**
 * Digest the compiled inputs of a generated scene. The result is
 * independent of the build configuration, so every build directory built
 * from this tree reports the same stamp. The listing beside the generated
 * sources is diagnostic output, not proof of what is currently on disk.
 */
export function computeBuildStamp(
    generatedDirectory: string,
    repositoryRoot = process.cwd(),
): BuildStamp {
    const inputs: StampInput[] = [];
    for (const path of compiledGeneratedFiles(generatedDirectory)) {
        inputs.push({
            path: `generated/${path}`,
            // Also covers same-size writes within one filesystem clock tick.
            sha256: digest(readFileSync(resolve(generatedDirectory, path))),
        });
    }
    // The native source set is the same for every scene and a population
    // run stamps every scene in one process; the digest cache reads the
    // shared native inputs once rather than once per scene.
    for (const path of nativeSourceFiles(repositoryRoot)) {
        inputs.push({
            path: `native/${path}`,
            sha256: contentDigest(resolve(repositoryRoot, "native", path)),
        });
    }
    const stamp = digest(
        Buffer.from(
            inputs.map((input) => `${input.path} ${input.sha256}`).join("\n"),
            "utf8",
        ),
    );
    return { stamp, inputs };
}

/** The build stamp is embedded as a string literal, including in each thin slice. */
export function binaryCarriesStamp(executable: string, stamp: string): boolean {
    return readFileSync(executable).includes(stamp);
}

/** The generated header body carrying the stamp into the executable. */
export function buildStampHeader(stamp: string): string {
    return `#pragma once

// Digest of the generated and native sources this executable was built
// from. bblitec recomputes it before measuring a scene and refuses a
// binary whose stamp no longer matches its inputs.
#define BBLITE_BUILD_STAMP "${stamp}"
`;
}

interface PayloadMismatch {
    path: string;
    reason: "missing" | "changed" | "unexpected";
}

/**
 * The shader files the build that produced the executable in
 * `executableDirectory` deploys, by name suffix: the list
 * `native/shader-deployment.cmake` derives from its compiled renderers and records
 * as `BBLITE_DEPLOYED_SHADER_SUFFIXES`, read from the CMake cache -- the
 * directory itself under Ninja, its parent under a multi-configuration
 * generator.
 */
export function executableDeployedShaderSuffixes(
    executableDirectory: string,
    cache?: Readonly<Record<string, string>>,
): readonly string[] {
    const directories = cache
        ? [executableDirectory]
        : [executableDirectory, resolve(executableDirectory, "..")];
    for (const directory of directories) {
        const suffixes = (cache ?? readCacheConfiguration(directory))
            ?.BBLITE_DEPLOYED_SHADER_SUFFIXES;
        if (suffixes === undefined) continue;
        const list = suffixes.split(";").filter((suffix) => suffix !== "");
        if (list.length === 0) {
            throw new Error(
                `${directory}/CMakeCache.txt records no BBLITE_DEPLOYED_SHADER_SUFFIXES.`,
            );
        }
        return list;
    }
    throw new Error(
        `No CMake cache with BBLITE_DEPLOYED_SHADER_SUFFIXES beside ${executableDirectory}; ` +
            "the deployed shader payload depends on the compiled backends. " +
            "Build the scene with 'scene -- process' first.",
    );
}

/** One directory a build deploys beside its executable. */
interface DeployedPayload {
    label: "shaders" | "assets";
    stamp: string;
    source: string;
    deployed: string;
    /** Whether the build deploys this source file (a `/`-separated relative path). */
    deploys: (path: string) => boolean;
}

/**
 * What a build deploys beside its executable, as source/destination pairs:
 * every generated asset, and the shader files its compiled renderers read.
 *
 * Two callers read it: the prune that removes what the generated tree no
 * longer has, and the guard that refuses to measure a stale one. They have to
 * agree on the set, or the guard reports something the prune never visits.
 */
export function deployedPayloads(
    executableDirectory: string,
    generatedDirectory: string,
    buildDirectory = executableDirectory,
    cache?: Readonly<Record<string, string>>,
): DeployedPayload[] {
    // Read on first use: a tree without shaders configures no suffix list.
    let shaderSuffixes: readonly string[] | undefined;
    return [
        {
            label: "shaders",
            stamp: resolve(buildDirectory, "bblite-shaders-deployed.stamp"),
            source: resolve(generatedDirectory, "upstream/shaders"),
            deployed: resolve(executableDirectory, "shaders"),
            deploys: (path) =>
                (shaderSuffixes ??= executableDeployedShaderSuffixes(
                    buildDirectory,
                    cache,
                )).some((suffix) => path.endsWith(suffix)),
        },
        {
            label: "assets",
            stamp: resolve(
                buildDirectory,
                resolve(executableDirectory) ===
                    resolve(buildDirectory, "Release")
                    ? ".bblite_assets-Release.stamp"
                    : ".bblite_assets.stamp",
            ),
            source: resolve(generatedDirectory, "assets"),
            deployed: resolve(executableDirectory, "assets"),
            deploys: () => true,
        },
    ];
}

/** The source files a payload deploys, as `/`-separated relative paths. */
export function expectedPayload({
    source,
    deploys,
}: Pick<DeployedPayload, "source" | "deploys">): Set<string> {
    return new Set(relativeFiles(source).filter(deploys));
}

/**
 * Compare a deployed directory beside the executable against the
 * generated tree it was copied from. The deploy runs post-build, so
 * a mismatch means the deployment never ran or its source changed after
 * the last build.
 */
export function comparePayload(
    payload: Pick<DeployedPayload, "source" | "deployed" | "deploys">,
    expected: ReadonlySet<string> = expectedPayload(payload),
): PayloadMismatch[] {
    const mismatches: PayloadMismatch[] = [];
    for (const path of expected) {
        const deployed = resolve(payload.deployed, path);
        if (!existsSync(deployed) || !statSync(deployed).isFile()) {
            mismatches.push({ path, reason: "missing" });
            continue;
        }
        if (
            !readFileSync(resolve(payload.source, path)).equals(
                readFileSync(deployed),
            )
        ) {
            mismatches.push({ path, reason: "changed" });
        }
    }
    for (const path of orphansAgainst(
        expected,
        relativeFiles(payload.deployed),
    )) {
        mismatches.push({ path, reason: "unexpected" });
    }
    return mismatches;
}

/** The guard and the prune use the same membership rule for deployed names. */
function orphansAgainst(
    expected: ReadonlySet<string>,
    deployedFiles: readonly string[],
): string[] {
    const orphans: string[] = [];
    for (const path of deployedFiles) {
        // Hidden deployment markers are not runtime payload.
        if (path.split("/").pop()?.startsWith(".")) {
            continue;
        }
        if (!expected.has(path)) {
            orphans.push(path);
        }
    }
    return orphans;
}

/**
 * Deployed files the generated tree no longer has — `comparePayload`'s
 * `unexpected` entries, computed without byte-comparing every expected
 * file first. The pre-build prune reads only these, so hashing the whole
 * matching payload to find them was pure cost; the measured-run guard
 * keeps the full byte-compare through `comparePayload`.
 */
export function payloadOrphans(
    payload: Pick<DeployedPayload, "source" | "deployed" | "deploys">,
    deployedFiles: readonly string[] = relativeFiles(payload.deployed),
    expected = expectedPayload(payload),
): string[] {
    const orphans = orphansAgainst(expected, deployedFiles);
    if (orphans.length > 0 && !existsSync(payload.source)) {
        // The caller deletes every returned path. With no generated directory
        // and no prior inventory we cannot establish who wrote these files.
        throw new Error(
            `Refusing to prune ${payload.deployed}: ${payload.source} is absent, but ${orphans[0]} remains. Move unexpected files aside or use a fresh build directory.`,
        );
    }
    return orphans;
}

/**
 * Ninja tracks the generated sources, but the deploy commands output a
 * single stamp. A removed copy or an edit with its mtime restored must
 * invalidate that stamp. Only compare bytes for files touched since sync.
 */
export function invalidateStaleDeployment(
    payload: DeployedPayload,
    expected = expectedPayload(payload),
): void {
    const { stamp } = payload;
    const marker = statSync(stamp, { throwIfNoEntry: false });
    if (!marker) return;
    for (const name of expected) {
        const source = resolve(payload.source, name);
        const destination = resolve(payload.deployed, name);
        const copy = statSync(destination, { throwIfNoEntry: false });
        if (
            !copy ||
            ((copy.ctimeMs > marker.mtimeMs ||
                statSync(source).ctimeMs > marker.mtimeMs) &&
                !readFileSync(source).equals(readFileSync(destination)))
        ) {
            rmSync(stamp, { force: true });
            return;
        }
    }
}

function readCacheBytes(buildDirectory: string): Buffer | undefined {
    const cachePath = resolve(buildDirectory, "CMakeCache.txt");
    return existsSync(cachePath) ? readFileSync(cachePath) : undefined;
}

function parseCacheConfiguration(bytes: Buffer): Record<string, string> {
    const values: Record<string, string> = {};
    for (const line of bytes.toString("utf8").split(/\r?\n/)) {
        const match = /^([A-Za-z0-9_]+):[A-Z]+=(.*)$/.exec(line);
        if (match) {
            values[match[1]!] = match[2]!;
        }
    }
    return values;
}

/** The CMake cache entries that shape what a build directory produces. */
export function readCacheConfiguration(
    buildDirectory: string,
): Record<string, string> | undefined {
    const bytes = readCacheBytes(buildDirectory);
    return bytes && parseCacheConfiguration(bytes);
}

/** The exact configuration whose bytes a shipping receipt identifies. */
export function readCacheSnapshot(buildDirectory: string) {
    const bytes = readCacheBytes(buildDirectory);
    return (
        bytes && {
            configuration: parseCacheConfiguration(bytes),
            digest: digest(bytes),
        }
    );
}

interface IncompatibleCacheEntry {
    cached?: string;
    name: string;
    requested?: string;
}

function requestedCacheConfiguration(
    configureArguments: readonly string[],
): Record<string, string> {
    const requested: Record<string, string> = {};
    const generatorIndex = configureArguments.indexOf("-G");
    if (generatorIndex >= 0 && configureArguments[generatorIndex + 1]) {
        requested.CMAKE_GENERATOR = configureArguments[generatorIndex + 1]!;
    }
    for (const argument of configureArguments) {
        if (!argument.startsWith("-D")) continue;
        const separator = argument.indexOf("=");
        if (separator > 2) {
            requested[argument.slice(2, separator)] = argument.slice(
                separator + 1,
            );
        }
    }
    return requested;
}

export function cachePathKey(path: string): string {
    const absolute = resolve(path);
    // CMake's in-build regeneration rewrites tool paths in their short DOS
    // spelling (C:/PROGRA~1/...); an existing file compares by its final path.
    const canonical = existsSync(absolute)
        ? realpathSync.native(absolute)
        : absolute;
    return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

export function sameCachePath(left: string, right: string): boolean {
    return left === right || cachePathKey(left) === cachePathKey(right);
}

/**
 * Cache values CMake cannot safely change in place.
 *
 * Ordinary project options can be reconfigured. A generator, compiler,
 * make program, toolchain, or vcpkg install root belongs to the build tree
 * itself; a mismatch means that disposable tree must be recreated before
 * configure. The unset toolchain direction matters because CMake otherwise
 * retains a toolchain accidentally omitted from a later invocation.
 */
export function incompatibleCacheEntries(
    cache: Readonly<Record<string, string>>,
    configureArguments: readonly string[],
): IncompatibleCacheEntry[] {
    const requested = requestedCacheConfiguration(configureArguments);
    const sticky = [
        "CMAKE_GENERATOR",
        "CMAKE_CXX_COMPILER",
        "CMAKE_MAKE_PROGRAM",
        "CMAKE_TOOLCHAIN_FILE",
        "VCPKG_INSTALLED_DIR",
    ] as const;
    const compareWhenUnset = new Set([
        "CMAKE_TOOLCHAIN_FILE",
        "VCPKG_INSTALLED_DIR",
    ]);
    const mismatches: IncompatibleCacheEntry[] = [];
    for (const name of sticky) {
        const cached = cache[name];
        const wanted = requested[name];
        if (cached === undefined) {
            if (wanted !== undefined) {
                mismatches.push({ name, requested: wanted });
            }
            continue;
        }
        if (wanted === undefined) {
            if (compareWhenUnset.has(name) && cached) {
                mismatches.push({ name, cached });
            }
            continue;
        }
        const matches =
            name === "CMAKE_GENERATOR"
                ? cached === wanted
                : sameCachePath(cached, wanted);
        if (!matches) {
            mismatches.push({ name, cached, requested: wanted });
        }
    }
    return mismatches;
}

function splitNinjaTokens(text: string): string[] {
    const tokens: string[] = [];
    let current = "";
    let index = 0;
    while (index < text.length) {
        const ch = text[index]!;
        if (ch === "$" && index + 1 < text.length) {
            const next = text[index + 1]!;
            if (next === " " || next === ":" || next === "$") {
                current += next;
                index += 2;
                continue;
            }
        }
        if (ch === " " || ch === "\t") {
            if (current !== "") {
                tokens.push(current);
                current = "";
            }
            index += 1;
            continue;
        }
        current += ch;
        index += 1;
    }
    if (current !== "") {
        tokens.push(current);
    }
    return tokens;
}

/**
 * Dependency paths listed on Ninja's `RERUN_CMAKE` build edge in `build.ninja`.
 * Handles Ninja `$\n` line continuations and `$:` / `$ ` / `$$` escapes.
 */
export function parseNinjaRerunDependencies(contents: string): string[] {
    const unfolded = contents.replace(/\$\r?\n[ \t]*/g, "");
    const dependencies: string[] = [];
    for (const line of unfolded.split(/\r?\n/)) {
        const match = /^build\s+[^:]*:\s*RERUN_CMAKE\s+(.*)$/.exec(line);
        if (!match) continue;
        for (const token of splitNinjaTokens(match[1]!)) {
            if (token === "|" || token === "||") break;
            dependencies.push(token);
        }
    }
    return dependencies;
}

function isCmakeTruthy(value: string | undefined): boolean {
    if (!value) return false;
    const upper = value.toUpperCase();
    return (
        upper === "ON" || upper === "TRUE" || upper === "1" || upper === "YES"
    );
}

function isCmakeNotFound(value: string | undefined): boolean {
    return !value || value.toUpperCase().endsWith("-NOTFOUND");
}

function extractReferencedNativeCacheEntries(
    buildNinjaContents: string,
    cacheDirectory: string,
): string[] {
    const normalizedRoot = resolve(cacheDirectory).replaceAll("\\", "/");
    const escapedRoot = normalizedRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const ninjaRoot = escapedRoot.replace(/:/g, "\\$?:");
    const pattern = new RegExp(
        `${ninjaRoot}/(headers/[^\\s"';|]+|sources/[^\\s"';|]+|pch/[^\\s"';|]+)`,
        "gi",
    );
    const entries = new Set<string>();
    const unfolded = buildNinjaContents.replace(/\$\r?\n[ \t]*/g, "");
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(unfolded)) !== null) {
        const raw = match[1]!.replace(/\$([: $])/g, "$1");
        if (raw.startsWith("headers/")) {
            const slash = raw.indexOf("/", "headers/".length);
            const headerDir = slash >= 0 ? raw.slice(0, slash) : raw;
            entries.add(resolve(cacheDirectory, headerDir));
        } else {
            entries.add(resolve(cacheDirectory, raw));
        }
    }
    return [...entries];
}

function hasNewerGeneratedSources(
    generatedDirectory: string,
    generationTime: number,
): boolean {
    for (const sub of ["upstream/src", "sources"]) {
        const directory = resolve(generatedDirectory, sub);
        if (!existsSync(directory)) continue;
        for (const file of relativeFiles(directory)) {
            if (!/\.(?:cpp|cxx|cc|c)$/i.test(file)) continue;
            // A restored mtime must not leave the graph pointing at an old cached copy.
            const { mtimeMs, ctimeMs } = statSync(resolve(directory, file));
            if (Math.max(mtimeMs, ctimeMs) > generationTime) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Whether CMake would regenerate a build tree before compiling it.
 *
 * `CMakeCache.txt` is configuration state, not a generation timestamp:
 * CMake leaves its mtime unchanged when a successful configure does not
 * change any cached value. `cmake.check_cache` is the generator-owned marker
 * refreshed by that configure, so it records that newer configure inputs were
 * already consumed. When `build.ninja` is present, its `RERUN_CMAKE` edges,
 * cached tool/native-cache paths, and (under the native cache) generated C++
 * timestamps are checked too so stale cached paths or updated generated units
 * trigger reconfigure before Ninja compiles.
 */
export function generatorWouldReconfigure(
    buildDirectory: string,
    generatedDirectory: string,
    repositoryRoot = process.cwd(),
): boolean {
    const generationMarker = resolve(
        buildDirectory,
        "CMakeFiles",
        "cmake.check_cache",
    );
    if (!existsSync(generationMarker)) return true;
    const generationTime = statSync(generationMarker).mtimeMs;
    const configureInputs = [
        ...nativeBuildFiles(repositoryRoot).map((path) =>
            resolve(repositoryRoot, "native", path),
        ),
        resolve(repositoryRoot, "native", "vcpkg.json"),
        resolve(repositoryRoot, "native", "patches", "manifest.json"),
        resolve(generatedDirectory, "features.cmake"),
    ];
    if (
        configureInputs.some(
            (input) =>
                existsSync(input) && statSync(input).mtimeMs > generationTime,
        )
    ) {
        return true;
    }

    const cache = readCacheConfiguration(buildDirectory);
    if (
        cache?.BBLITE_CCACHE &&
        !isCmakeNotFound(cache.BBLITE_CCACHE) &&
        !existsSync(cache.BBLITE_CCACHE)
    ) {
        return true;
    }
    const nativeCacheActive =
        isCmakeTruthy(cache?.BBLITE_NATIVE_CACHE) &&
        Boolean(cache?.BBLITE_NATIVE_CACHE_DIR);
    if (nativeCacheActive) {
        const cacheDir = cache!.BBLITE_NATIVE_CACHE_DIR!;
        if (!existsSync(cacheDir)) return true;
        if (hasNewerGeneratedSources(generatedDirectory, generationTime)) {
            return true;
        }
    }

    const buildNinjaPath = resolve(buildDirectory, "build.ninja");
    if (existsSync(buildNinjaPath)) {
        const buildNinja = readFileSync(buildNinjaPath, "utf8");
        for (const dependency of parseNinjaRerunDependencies(buildNinja)) {
            const resolved = resolve(buildDirectory, dependency);
            if (!existsSync(resolved)) return true;
            if (statSync(resolved).mtimeMs > generationTime) return true;
        }
        if (nativeCacheActive) {
            const cacheDir = cache!.BBLITE_NATIVE_CACHE_DIR!;
            for (const entry of extractReferencedNativeCacheEntries(
                buildNinja,
                cacheDir,
            )) {
                if (!existsSync(entry)) return true;
            }
        }
    }

    return false;
}
