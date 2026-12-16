// Whether a scene's generated tree is already what generating it again
// would produce.
//
// `scene -- process all` used to regenerate every registered scene on
// every run, because nothing recorded what a generation had read: the
// warm floor of the population loop was the generation stage, paid in
// full for a PAL edit that touched no scene. Generation is a function of
// a small, enumerable input set -- the compiler (`dist`), the pinned
// package, the pins under `upstream/`, the scene's own reached files, the
// CLI arguments, the two environment variables generation reads and the
// browser the bakes run in -- and `manifest.json` lists the reached files,
// so "would this run write the same bytes" is a digest comparison. A hit
// skips the compiler; a miss, or anything the digest cannot see,
// regenerates exactly as before.
//
// Inputs are keyed by their bytes: a checkout, rebase or stash rewrites
// every file it touches with a new mtime and the same content, and a
// stamp keyed on mtimes regenerated the whole registry after each one.
// A population run caches shared input digests within the process.
// Outputs use file identity, size and timestamps to detect replacement
// or edits without reading every packaged asset on every cache hit.
//
// The record lives under `artifacts/`, not inside the generated tree:
// a record that moves with the compiler's own stamp would make two
// byte-identical generations differ. It carries the input list
// itself, so a staleness check never parses a manifest.
//
// Two things the input digest deliberately does NOT cover, and what
// covers them instead:
//
//   * native implementation files (not shared compiler inputs like
//     file_types.inc). They reach the tree only through
//     the build stamp, which is derived rather than generated: a hit
//     recomputes it over the unchanged generated C++ and the current
//     native sources and rewrites the two stamp files if they moved, so a
//     PAL edit still refuses a stale binary without regenerating a scene.
//   * the generated files themselves. Hand-instrumenting one under
//     `generated/` has always been undone by the next compile; the output
//     digest keeps that contract, since a rewritten or missing output is a
//     miss.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import {
    isRelativeSpecifier,
    moduleSpecifiers,
} from "./typescript-module-specifiers.js";
import { browserIdentity } from "./bake-cache.js";
import {
    buildStampHeader,
    buildStampHeaderPath,
    buildStampInputsPath,
    computeBuildStamp,
} from "./build-stamp.js";
import { GeneratedTree, isCompiledShaderOutput } from "./generated-tree.js";
import {
    contentFingerprint,
    contentDigest,
    hashEntries,
    listFiles,
    metadataFingerprint,
    writeJsonRecord,
} from "./tooling/records.js";
import { artifactDirectory } from "./tooling/artifacts.js";
import { arrayOf, isRecord, isString } from "./json-fields.js";
import { compilerDistSource } from "./repository-root.js";
import type { HostPageProgram } from "./compiler/types.js";

const requireModule = createRequire(import.meta.url);
function configuredAtlas(
    repositoryRoot: string,
): ReturnType<
    typeof import("./sprite-atlas-bundle.js").configuredSpriteAtlasBundle
> {
    if (process.env.BBLITE_SPRITE_ATLAS_BUNDLE === undefined) return undefined;
    const { configuredSpriteAtlasBundle } = requireModule(
        "./sprite-atlas-bundle.js",
    ) as typeof import("./sprite-atlas-bundle.js");
    return configuredSpriteAtlasBundle(repositoryRoot);
}

/** Inputs to packaging after TypeScript lowering: the compiler's projection and the files packaging reads. */
export interface PackagingInputs {
    readonly projection: string;
    readonly files: string[];
}

interface GenerationStamp {
    version: 2;
    /** The repository files the generation read, as the manifest lists them. */
    inputs: string[];
    /** Digest of everything the generation read. */
    input: string;
    /** Metadata fingerprint of the files generation wrote. */
    output: string;
    packaging?: { files: string[]; input: string };
    /** Wall time the generation took, a scheduling hint for the next one. */
    durationMs?: number;
}

interface GenerationScene {
    id: string;
    output: string;
    source?: string | undefined;
    title?: string | undefined;
    publicDir?: string | undefined;
    conditions?: readonly string[] | undefined;
    page?: HostPageProgram | undefined;
    parity?:
        | {
              referenceSearch?: string | undefined;
              attribution?:
                  | {
                        drawIds: boolean;
                        triangleClusters: boolean;
                    }
                  | undefined;
          }
        | undefined;
}

/**
 * The compile-affecting options carried on a scene definition itself (used
 * when `cli.js --scene <id>` resolves them from the registry rather than
 * receiving them as explicit CLI flags). `undefined` for minimal `{ id, output }`
 * callers whose flags are spelled out in `compilerArguments`.
 */
function sceneCompileIdentity(scene: GenerationScene): string | undefined {
    if (
        scene.source === undefined &&
        scene.title === undefined &&
        scene.publicDir === undefined &&
        scene.conditions === undefined &&
        scene.page === undefined &&
        scene.parity === undefined
    ) {
        return undefined;
    }
    return JSON.stringify({
        source: scene.source,
        output: scene.output,
        title: scene.title,
        publicDir: scene.publicDir,
        conditions: scene.conditions,
        page: scene.page,
        referenceSearch: scene.parity?.referenceSearch,
        idDiagnostics: Boolean(
            scene.parity?.attribution?.drawIds ||
            scene.parity?.attribution?.triangleClusters,
        ),
    });
}

/** Keep ad-hoc output records separate from the registry's scene ids. */
export function entryGenerationId(output: string): string {
    return `entries/${hashEntries([resolve(output)])}`;
}

/** New public files, including previously missing fetch targets, have no manifest entry. */
export function publicDirectoryMembership(
    ...directories: (string | undefined)[]
): string {
    const roots = new Set(
        directories.flatMap((directory) =>
            directory ? [resolve(directory)] : [],
        ),
    );
    return hashEntries([...roots].flatMap((root) => listFiles(root)));
}

/** Where a scene's record lives; the directory is disposable. */
export function generationStampPath(
    sceneId: string,
    repositoryRoot = process.cwd(),
): string {
    return resolve(
        repositoryRoot,
        artifactDirectory("generation-stamps", `${sceneId}.json`),
    );
}

/**
 * How long the scene's last recorded generation took, stale or not: the
 * generation stage starts the longest ones first (`orderByHistoricalCost`)
 * so the largest applications stop finishing last. `undefined` without a
 * record, which schedules the scene first.
 */
export function historicalGenerationCostMs(
    sceneId: string,
    repositoryRoot = process.cwd(),
): number | undefined {
    return readGenerationStamp(generationStampPath(sceneId, repositoryRoot))
        ?.durationMs;
}

const compilerEntries = ["bblitec.js", "cli.js"];

function isInsideDirectory(candidate: string, directory: string): boolean {
    const rel = relative(directory, candidate);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * The emitted JS reachable from the compiler entry points. A missing
 * dependency means the caller must fingerprint the entire directory.
 * Source snippets inside strings aren't imports of the compiler.
 */
export function compilerClosureFiles(
    distSrcDirectory: string,
): string[] | undefined {
    const root = resolve(distSrcDirectory);
    const files = new Set(compilerEntries.map((entry) => resolve(root, entry)));
    for (const path of files) {
        let source: string;
        try {
            source = readFileSync(path, "utf8");
        } catch {
            return undefined;
        }
        const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
        for (const { text } of moduleSpecifiers(file, { nodeBridges: true })) {
            if (!isRelativeSpecifier(text) || !/\.[mc]?js$/.test(text))
                continue;
            const target = resolve(dirname(path), text);
            if (isInsideDirectory(target, root)) files.add(target);
        }
    }
    return [...files].sort();
}

/**
 * Parsing the entire compiler costs more than reading it. Reuse its module
 * list only while every listed path and byte still matches: a new edge
 * must change an importer already in the list.
 */
export function compilerFingerprint(
    root: string,
    repositoryRoot: string,
): string {
    const record = generationStampPath("compiler/closure", repositoryRoot);
    const digest = (files: string[]): string =>
        hashEntries(
            files.map((file) => {
                const path = relative(root, file).replaceAll("\\", "/");
                const sha = createHash("sha256")
                    .update(readFileSync(file))
                    .digest("hex");
                return `${path}\t${sha}`;
            }),
        );
    try {
        const previous: unknown = JSON.parse(readFileSync(record, "utf8"));
        if (
            isRecord(previous) &&
            arrayOf(previous.files, isString) &&
            typeof previous.digest === "string"
        ) {
            const files = previous.files.map((file) => resolve(root, file));
            if (
                compilerEntries.every((entry) =>
                    files.includes(resolve(root, entry)),
                ) &&
                files.every((file) => isInsideDirectory(file, root)) &&
                digest(files) === previous.digest
            )
                return previous.digest;
        }
    } catch {
        // Missing or unreadable record, or a module moved: trace the imports.
    }
    const files = compilerClosureFiles(root);
    if (!files) return contentFingerprint([root]);
    const fingerprint = digest(files);
    writeJsonRecord(record, {
        files: files.map((file) => relative(root, file).replaceAll("\\", "/")),
        digest: fingerprint,
    });
    return fingerprint;
}

/**
 * The inputs every scene's generation shares -- the compiler, the pinned
 * package, the pins, the runtime and the browser -- digested once per
 * process rather than once per scene: a population run asks 229 times.
 * The compiler is its transitive emitted JavaScript closure under `dist/src`,
 * digested by content: the build wrapper's own stamp follows source mtimes,
 * which a checkout moves without changing a byte of what runs. `undefined`
 * when there is no compiler to digest.
 */
const sharedInputsByRoot = new Map<string, string | undefined>();

function sharedGenerationInputs(repositoryRoot: string): string | undefined {
    if (sharedInputsByRoot.has(repositoryRoot)) {
        return sharedInputsByRoot.get(repositoryRoot);
    }
    const compiler = compilerDistSource();
    const compilerDigest = existsSync(compiler)
        ? compilerFingerprint(compiler, repositoryRoot)
        : undefined;
    const shared = compilerDigest
        ? hashEntries([
              `node ${process.version}`,
              `dist ${compilerDigest}`,
              `pins ${contentFingerprint([
                  resolve(repositoryRoot, "package-lock.json"),
                  resolve(repositoryRoot, "upstream"),
                  resolve(repositoryRoot, "native/vcpkg.json"),
                  resolve(
                      repositoryRoot,
                      "native/include/bblite/file_types.inc",
                  ),
              ])}`,
              `CHROME_PATH=${process.env.CHROME_PATH ?? ""}`,
              `BBLITE_BAKE_CACHE=${process.env.BBLITE_BAKE_CACHE ?? ""}`,
              `browser ${browserIdentity() ?? "missing"}`,
          ])
        : undefined;
    sharedInputsByRoot.set(repositoryRoot, shared);
    return shared;
}

/**
 * Digest of everything one generation reads, over a known input list.
 * A missing file, or one changed during a generation being recorded,
 * cannot prove a hit. Check the status time too: an editor can restore mtime.
 */
function generationInputFingerprint(
    scene: GenerationScene,
    inputs: readonly string[],
    compilerArguments: readonly string[],
    repositoryRoot = process.cwd(),
    startedAt?: number,
): string | undefined {
    const shared = sharedGenerationInputs(repositoryRoot);
    if (shared === undefined) return undefined;
    // Outside sharedInputsByRoot: switches/edits must invalidate in this process
    // too. Generation children inherit the same explicit bundle selection.
    const atlas = configuredAtlas(repositoryRoot);
    const sceneOptions = sceneCompileIdentity(scene);
    const entries = [
        "generation-stamp v3",
        `shared ${shared}`,
        ...(atlas ? [`sprite-atlas-bundle ${atlas.identity}`] : []),
        `arguments ${JSON.stringify(compilerArguments)}`,
        ...(sceneOptions !== undefined ? [`scene ${sceneOptions}`] : []),
    ];
    for (const input of [...inputs].sort()) {
        const path = resolve(repositoryRoot, input);
        const stat = statSync(path, { throwIfNoEntry: false });
        if (
            !stat?.isFile() ||
            (startedAt !== undefined &&
                Math.max(stat.mtimeMs, stat.ctimeMs) >= startedAt)
        )
            return undefined;
        entries.push(`${input}\t${contentDigest(path, stat)}`);
    }
    return hashEntries(entries);
}

/**
 * Whether a generated file is one generation itself wrote, as opposed to
 * the shader compiler's later products or the stamp pair a hit rewrites.
 */
function isGenerationOutput(relativePath: string): boolean {
    return (
        !(
            relativePath.startsWith("upstream/shaders/") &&
            isCompiledShaderOutput(relativePath)
        ) &&
        relativePath !== buildStampHeaderPath &&
        relativePath !== buildStampInputsPath
    );
}

/** Shader products and the refreshed stamp pair are not generation outputs. */
export function generationOutputFingerprint(outputDirectory: string): string {
    return metadataFingerprint([outputDirectory], isGenerationOutput);
}

function readGenerationStamp(path: string): GenerationStamp | undefined {
    if (!existsSync(path)) return undefined;
    try {
        const value = JSON.parse(
            readFileSync(path, "utf8"),
        ) as Partial<GenerationStamp>;
        if (
            value.version === 2 &&
            Array.isArray(value.inputs) &&
            value.inputs.every((entry) => typeof entry === "string") &&
            typeof value.input === "string" &&
            typeof value.output === "string" &&
            (value.durationMs === undefined ||
                (Number.isFinite(value.durationMs) && value.durationMs >= 0))
        ) {
            return value as GenerationStamp;
        }
    } catch {
        // An unreadable record is no record.
    }
    return undefined;
}

/**
 * Whether the tree under `scene.output` is what generating `scene` with
 * `compilerArguments` would write now.
 */
export function generationIsCurrent(
    scene: GenerationScene,
    compilerArguments: readonly string[],
    repositoryRoot = process.cwd(),
): boolean {
    const recorded = readGenerationStamp(
        generationStampPath(scene.id, repositoryRoot),
    );
    return (
        recorded !== undefined &&
        generationInputFingerprint(
            scene,
            recorded.inputs,
            compilerArguments,
            repositoryRoot,
        ) === recorded.input &&
        generationOutputFingerprint(resolve(scene.output)) === recorded.output
    );
}

/**
 * Hash ordered manifest data, not V8's array storage or object identities.
 * Escape the tag prefix so real strings cannot alias values JSON would lose.
 * Unexpected non-data values make the projection ineligible for reuse.
 */
export function packagingFingerprint(
    manifest: unknown,
    payloads: ReadonlyMap<string, string>,
): string | undefined {
    let supported = true;
    const text = JSON.stringify(
        [manifest, [...payloads]],
        function (this: object, key: string, value: unknown) {
            if (value === undefined)
                return Object.hasOwn(this, key) ? "#undefined" : "#hole";
            if (typeof value === "number") {
                if (Object.is(value, -0)) return "#-0";
                if (!Number.isFinite(value)) return `#${value}`;
            }
            if (typeof value === "string" && value.startsWith("#"))
                return "#" + value;
            if (
                value !== null &&
                typeof value === "object" &&
                !Array.isArray(value)
            ) {
                const prototype: unknown = Object.getPrototypeOf(value);
                if (prototype !== Object.prototype && prototype !== null)
                    supported = false;
            }
            return value;
        },
    );
    return supported
        ? createHash("sha256").update(text).digest("hex")
        : undefined;
}

/** A source edit can change the application C++ without changing any packaging input. */
export function currentPackaging(
    scene: GenerationScene,
    compilerArguments: readonly string[],
    projection: string,
    repositoryRoot = process.cwd(),
): PackagingInputs | undefined {
    const recorded = readGenerationStamp(
        generationStampPath(scene.id, repositoryRoot),
    );
    const packaging = recorded?.packaging;
    if (
        !recorded ||
        !packaging ||
        !arrayOf(packaging.files, isString) ||
        typeof packaging.input !== "string" ||
        generationInputFingerprint(
            scene,
            packaging.files,
            [...compilerArguments, projection],
            repositoryRoot,
        ) !== packaging.input ||
        generationOutputFingerprint(resolve(scene.output)) !== recorded.output
    )
        return undefined;
    return { projection, files: packaging.files };
}

/**
 * Refresh the stamp from both source trees, including native builds that
 * skip generation. Returns whether either file moved.
 */
export function refreshBuildStamp(
    outputDirectory: string,
    options: { repositoryRoot?: string } = {},
): boolean {
    const output = resolve(outputDirectory);
    const { stamp, inputs } = computeBuildStamp(output, options.repositoryRoot);
    const tree = new GeneratedTree(output);
    const wroteHeader = tree.write(
        buildStampHeaderPath,
        buildStampHeader(stamp),
    );
    const wroteListing = tree.write(
        buildStampInputsPath,
        `${JSON.stringify({ stamp, inputs }, null, 2)}\n`,
    );
    return wroteHeader || wroteListing;
}

/**
 * Record a generation that just completed, unless one of its inputs was
 * written while it ran -- a file edited mid-generation may or may not be
 * in the tree, so no record is written and the next run regenerates.
 * `startedAt` is the millisecond clock reading taken before the compiler
 * was launched; `durationMs` is the work the generation cost when that is
 * not simply the time since then (a specialization that ran after a wait).
 */
export function recordGeneration(
    scene: GenerationScene,
    compilerArguments: readonly string[],
    startedAt: number,
    options: {
        durationMs?: number;
        repositoryRoot?: string;
        packaging?: PackagingInputs;
    } = {},
): boolean {
    const repositoryRoot = options.repositoryRoot ?? process.cwd();
    const output = resolve(scene.output);
    const manifestPath = resolve(output, "manifest.json");
    if (!existsSync(manifestPath)) return false;
    const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (
        !isRecord(manifest) ||
        !Array.isArray(manifest.inputs) ||
        !manifest.inputs.every(
            (entry): entry is string => typeof entry === "string",
        )
    )
        return false;
    const inputs = manifest.inputs;
    // A valid bundle replaced while the child ran must not stamp the old PNG
    // with the new identity. The manifest records the bytes actually consumed.
    const atlas = configuredAtlas(repositoryRoot);
    if (
        Array.isArray(manifest.assets) &&
        manifest.assets.some(
            (asset) =>
                isRecord(asset) &&
                asset.kind === "sprite-atlas" &&
                (isRecord(asset.spriteAtlasProducer)
                    ? asset.spriteAtlasProducer.bundleSha256
                    : undefined) !== atlas?.identity,
        )
    )
        return false;
    const input = generationInputFingerprint(
        scene,
        inputs,
        compilerArguments,
        repositoryRoot,
        startedAt,
    );
    if (input === undefined) return false;
    const packaging = options.packaging;
    const packageInput =
        packaging &&
        generationInputFingerprint(
            scene,
            packaging.files,
            [...compilerArguments, packaging.projection],
            repositoryRoot,
            startedAt,
        );
    if (packaging && packageInput === undefined) return false;
    writeJsonRecord(generationStampPath(scene.id, repositoryRoot), {
        version: 2,
        inputs,
        input,
        output: generationOutputFingerprint(output),
        ...(packaging && packageInput
            ? { packaging: { files: packaging.files, input: packageInput } }
            : {}),
        durationMs: options.durationMs ?? Date.now() - startedAt,
    } satisfies GenerationStamp);
    return true;
}
