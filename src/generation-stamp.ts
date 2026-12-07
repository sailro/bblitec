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
// The digests are cached per process by size and mtime, so a population
// run reads each shared input once; the repository's own tools -- the
// compiler under `dist/`, the pins -- are digested the same way. Outputs
// are keyed by size and mtime, the identity ninja trusts for the same
// files one step later: nothing rewrites them with identical bytes, and
// an edited one must miss.
//
// The record lives under `artifacts/`, not inside the generated tree:
// a record that moves with the compiler's own stamp would make two
// byte-identical generations differ. It carries the input list
// itself, so a staleness check never parses a manifest.
//
// Two things the input digest deliberately does NOT cover, and what
// covers them instead:
//
//   * the handwritten native sources. They reach the tree only through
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
import { dirname, relative, resolve } from "node:path";
import { createRequire } from "node:module";
import { browserIdentity } from "./bake-cache.js";
import {
    buildStampHeader,
    buildStampHeaderPath,
    buildStampInputsPath,
    computeBuildStamp,
    type StampInput,
} from "./build-stamp.js";
import { GeneratedTree, isCompiledShaderOutput } from "./generated-tree.js";
import {
    contentFingerprint,
    hashEntries,
    inputIdentity,
    metadataFingerprint,
    writeJsonRecord,
} from "./tooling/records.js";
import { artifactDirectory } from "./tooling/artifacts.js";
import { isRecord } from "./json-fields.js";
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

interface GenerationStamp {
    version: 2;
    /** The repository files the generation read, as the manifest lists them. */
    inputs: string[];
    /** Digest of everything the generation read. */
    input: string;
    /** Digest of the size and mtime of everything it wrote. */
    output: string;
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

/**
 * Strip JS line and block comments while preserving string literals so
 * prose comments cannot masquerade as relative module imports.
 */
function stripJsComments(source: string): string {
    if (!source.includes("//") && !source.includes("/*")) {
        return source;
    }
    const chunks: string[] = [];
    let spanStart = 0;
    let index = 0;
    while (index < source.length) {
        const ch = source[index]!;
        const next = source[index + 1];
        if (ch === "'" || ch === '"' || ch === "`") {
            const quote = ch;
            index += 1;
            while (index < source.length) {
                const c = source[index]!;
                index += 1;
                if (c === "\\") {
                    if (index < source.length) {
                        index += 1;
                    }
                    continue;
                }
                if (c === quote) break;
            }
            continue;
        }
        if (ch === "/" && next === "/") {
            if (index > spanStart) {
                chunks.push(source.slice(spanStart, index));
            }
            index += 2;
            while (index < source.length && source[index] !== "\n") {
                index += 1;
            }
            spanStart = index;
            continue;
        }
        if (ch === "/" && next === "*") {
            if (index > spanStart) {
                chunks.push(source.slice(spanStart, index));
            }
            chunks.push(" ");
            index += 2;
            while (
                index + 1 < source.length &&
                !(source[index] === "*" && source[index + 1] === "/")
            ) {
                index += 1;
            }
            index = Math.min(source.length, index + 2);
            spanStart = index;
            continue;
        }
        index += 1;
    }
    if (spanStart < source.length) {
        chunks.push(source.slice(spanStart));
    }
    return chunks.join("");
}

const RELATIVE_MODULE_PATTERN =
    /(?:\bfrom\s+|(?:^|[;\n\r])[ \t]*import[ \t]+)["'](\.\.?\/[^"']+\.(?:m|c)?js)["']|\b(?:import|require(?:Module)?)\s*\(\s*["'](\.\.?\/[^"']+\.(?:m|c)?js)["']\s*\)|\bnew\s+URL\s*\(\s*["'](\.\.?\/[^"']+\.(?:m|c)?js)["']\s*,\s*import\.meta\.url\s*\)/g;

function extractRelativeModuleSpecifiers(source: string): string[] {
    const stripped = stripJsComments(source);
    const specifiers = new Set<string>();
    RELATIVE_MODULE_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = RELATIVE_MODULE_PATTERN.exec(stripped)) !== null) {
        const specifier = match[1] ?? match[2] ?? match[3];
        if (specifier) specifiers.add(specifier);
    }
    return [...specifiers];
}

function isInsideDirectory(candidate: string, directory: string): boolean {
    const rel = relative(directory, candidate);
    return rel !== "" && !rel.startsWith("..") && !rel.startsWith("/");
}

function compilerClosure(
    distSrcDirectory: string,
): { readonly files: string[]; readonly digest: string } | undefined {
    const root = resolve(distSrcDirectory);
    const entries = [resolve(root, "bblitec.js"), resolve(root, "cli.js")];
    if (!entries.every((entry) => existsSync(entry))) {
        return undefined;
    }
    const digests = new Map<string, string>();
    const queue = [...entries];
    while (queue.length > 0) {
        const current = queue.pop()!;
        if (digests.has(current)) continue;
        let bytes: Buffer;
        try {
            bytes = readFileSync(current);
        } catch {
            return undefined;
        }
        digests.set(current, createHash("sha256").update(bytes).digest("hex"));
        const base = dirname(current);
        for (const specifier of extractRelativeModuleSpecifiers(
            bytes.toString("utf8"),
        )) {
            const target = resolve(base, specifier);
            if (!isInsideDirectory(target, root)) continue;
            if (!existsSync(target)) return undefined;
            if (!digests.has(target)) queue.push(target);
        }
    }
    const files = [...digests.keys()].sort();
    // Matches `contentFingerprint(files)` entry layout (`<rel>/\t<sha256>`).
    const digest = hashEntries(
        files.map((file) => {
            const rootKey = relative(process.cwd(), file).replaceAll("\\", "/");
            return `${rootKey}/\t${digests.get(file)!}`;
        }),
    );
    return { files, digest };
}

/**
 * The transitive emitted JavaScript closure reachable from `bblitec.js` and
 * `cli.js` under `distSrcDirectory`. Restricting the generation stamp to this
 * closure means edits to build/harness/shipping modules outside the compiler
 * do not invalidate scene generation stamps. Returns `undefined` if the entry
 * points are absent or any relative import cannot be resolved, in which case
 * callers fall back to fingerprinting the whole directory.
 */
export function compilerClosureFiles(
    distSrcDirectory: string,
): string[] | undefined {
    return compilerClosure(distSrcDirectory)?.files;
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
        ? (compilerClosure(compiler)?.digest ?? contentFingerprint([compiler]))
        : undefined;
    const shared = compilerDigest
        ? hashEntries([
              `node ${process.version}`,
              `dist ${compilerDigest}`,
              `pins ${contentFingerprint([
                  resolve(repositoryRoot, "package-lock.json"),
                  resolve(repositoryRoot, "upstream"),
                  resolve(repositoryRoot, "native/vcpkg.json"),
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
 * `undefined` when there is no compiler to digest, which the caller
 * treats as a miss.
 */
function generationInputFingerprint(
    scene: GenerationScene,
    inputs: readonly string[],
    compilerArguments: readonly string[],
    repositoryRoot = process.cwd(),
): string | undefined {
    const shared = sharedGenerationInputs(repositoryRoot);
    if (shared === undefined) return undefined;
    // Outside sharedInputsByRoot: switches/edits must invalidate in this process
    // too. Generation children inherit the same explicit bundle selection.
    const atlas = configuredAtlas(repositoryRoot);
    const sceneOptions = sceneCompileIdentity(scene);
    return hashEntries([
        "generation-stamp v3",
        `shared ${shared}`,
        ...(atlas ? [`sprite-atlas-bundle ${atlas.identity}`] : []),
        `arguments ${JSON.stringify(compilerArguments)}`,
        ...(sceneOptions !== undefined ? [`scene ${sceneOptions}`] : []),
        ...[...inputs]
            .sort()
            .map(
                (input) => `${input}\t${inputIdentity(input, repositoryRoot)}`,
            ),
    ]);
}

/**
 * Whether a generated file is one generation itself wrote, as opposed to
 * the shader compiler's later products or the stamp pair a hit rewrites.
 */
function isGenerationOutput(relativePath: string): boolean {
    return (
        !isCompiledShaderOutput(relativePath) &&
        relativePath !== buildStampHeaderPath &&
        relativePath !== buildStampInputsPath
    );
}

/** Digest of the size and mtime of every file generation wrote. */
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
 * The generated half of the previous stamp listing, reusable on a hit:
 * the output digest has just proved no generated file moved, so their
 * digests are the ones recorded, and only the native half is recomputed.
 * Anything unreadable falls back to digesting the tree.
 */
function recordedGeneratedInputs(
    outputDirectory: string,
): StampInput[] | undefined {
    const listing = resolve(outputDirectory, buildStampInputsPath);
    if (!existsSync(listing)) return undefined;
    try {
        const value = JSON.parse(readFileSync(listing, "utf8")) as {
            inputs?: StampInput[];
        };
        return value.inputs?.filter((input) =>
            input.path.startsWith("generated/"),
        );
    } catch {
        return undefined;
    }
}

/**
 * Rewrite the build stamp pair over an unchanged generated tree so the
 * executable's identity follows the native sources. Returns whether either
 * file moved.
 */
export function refreshBuildStamp(
    outputDirectory: string,
    options: { generatedInputsChanged?: boolean } = {},
): boolean {
    const output = resolve(outputDirectory);
    const { stamp, inputs } = computeBuildStamp(
        output,
        process.cwd(),
        options.generatedInputsChanged
            ? undefined
            : recordedGeneratedInputs(output),
    );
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
    options: { durationMs?: number; repositoryRoot?: string } = {},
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
    const editedDuringRun = inputs.some((input) => {
        const path = resolve(repositoryRoot, input);
        return existsSync(path) && statSync(path).mtimeMs >= startedAt;
    });
    if (editedDuringRun) return false;
    const input = generationInputFingerprint(
        scene,
        inputs,
        compilerArguments,
        repositoryRoot,
    );
    if (input === undefined) return false;
    writeJsonRecord(generationStampPath(scene.id, repositoryRoot), {
        version: 2,
        inputs,
        input,
        output: generationOutputFingerprint(output),
        durationMs: options.durationMs ?? Date.now() - startedAt,
    } satisfies GenerationStamp);
    return true;
}
