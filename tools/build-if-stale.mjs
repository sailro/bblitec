// Reuse dist only when compiler inputs match and every recorded output exists.
// Stamp inputs before compiling; publish the output inventory only on success.
// Incremental edits skip clean-dist, prune outputs of deleted sources, and let
// tsgo --incremental rewrite only changed outputs.
// clean-dist refuses rebuilding underneath a live scene-command process.
// Plain JavaScript because this wrapper runs before TypeScript compilation.
import { createHash } from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { withDistWriter } from "./dist-access.mjs";

const {
    values: { force, "src-only": srcOnly },
} = parseArgs({
    options: {
        force: { type: "boolean", default: false },
        "src-only": { type: "boolean", default: false },
    },
});
const root = join(fileURLToPath(import.meta.url), "..", "..");
const stampPath = join(root, "dist", ".build-stamp");
const srcStampPath = join(root, "dist", ".build-stamp.src");
const fullBuildInfoPath = join(root, "dist", ".tsbuildinfo");
const srcBuildInfoPath = join(root, "dist", ".tsbuildinfo.src");
const STAMP_BASENAMES = new Set([".build-stamp", ".build-stamp.src"]);
process.chdir(root);

/** Every file under `directory`, as sorted repo-relative forward-slash
 *  paths. All files, not just `.ts`: a stray input rebuilding more is
 *  cheap, a missed input running stale dist is not.
 * @param {string} directory
 * @param {string} prefix
 * @param {Array<{ path: string, relative: string }>} out
 */
function listFiles(directory, prefix, out) {
    let entries;
    try {
        entries = readdirSync(directory, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        const path = join(directory, entry.name);
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            listFiles(path, relative, out);
        } else {
            out.push({ path, relative });
        }
    }
    return out;
}

/**
 * Digest one list of files by repo-relative path, size and mtimeMs.
 * Returns undefined when any listed file cannot be statted.
 * @param {string} header
 * @param {Array<{ path: string, relative: string }>} files
 */
function digestMetadata(header, files) {
    const lines = [header];
    const sorted = [...files].sort((left, right) =>
        left.relative < right.relative ? -1 : 1,
    );
    for (const file of sorted) {
        let stats;
        try {
            stats = statSync(file.path);
        } catch {
            return undefined;
        }
        lines.push(`${file.relative}\t${stats.size}\t${stats.mtimeMs}`);
    }
    return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/**
 * The compiler-input stamps: common config/versions, `src/`, and `test/`.
 * The Go compiler emits this project while the legacy JavaScript package
 * remains the runtime compiler API used by bblitec itself. An `npm install`
 * can move either dependency without a source edit. Returns undefined when
 * anything cannot be statted, which the caller treats as "rebuild".
 *
 * Mtimes make it a fast reuse key, not the compiler's identity: a checkout
 * rewrites them without changing a byte, so a record naming the compiler
 * digests its `dist/src` closure by content instead.
 */
function computeStamps() {
    let nativeCompilerVersion;
    let compilerApiVersion;
    try {
        nativeCompilerVersion = JSON.parse(
            readFileSync(
                join(
                    root,
                    "node_modules",
                    "@typescript",
                    "native",
                    "package.json",
                ),
                "utf8",
            ),
        ).version;
        compilerApiVersion = JSON.parse(
            readFileSync(
                join(root, "node_modules", "typescript", "package.json"),
                "utf8",
            ),
        ).version;
    } catch {
        return undefined;
    }
    const header = `v3 native=${nativeCompilerVersion} api=${compilerApiVersion}`;
    /** @type {Array<{ path: string, relative: string }>} */
    const commonFiles = [];
    for (const single of [
        "tsconfig.json",
        "package.json",
        "package-lock.json",
    ]) {
        commonFiles.push({ path: join(root, single), relative: single });
    }
    const tsconfigSrc = join(root, "tsconfig.src.json");
    if (existsSync(tsconfigSrc)) {
        commonFiles.push({ path: tsconfigSrc, relative: "tsconfig.src.json" });
    }
    const srcFiles = listFiles(join(root, "src"), "src", []);
    const testFiles = srcOnly ? [] : listFiles(join(root, "test"), "test", []);
    const common = digestMetadata(`${header} common`, commonFiles);
    const src = digestMetadata(`${header} src`, srcFiles);
    const test = digestMetadata(`${header} test`, testFiles);
    if (common === undefined || src === undefined || test === undefined) {
        return undefined;
    }
    const input = createHash("sha256")
        .update([header, common, src, test].join("\n"))
        .digest("hex");
    const sources = [...srcFiles, ...testFiles]
        .map(({ relative }) => relative)
        .sort();
    return { common, src, test, input, sources };
}

/**
 * @typedef {{
 *   version: number,
 *   input: string,
 *   common?: string,
 *   src?: string,
 *   test?: string,
 *   sources?: string[],
 *   outputs: string[]
 * }} RecordedStamp
 */

/**
 * @param {string} path
 * @returns {RecordedStamp | undefined}
 */
function readRecordedStamp(path) {
    try {
        /** @type {Partial<RecordedStamp>} */
        const recorded = JSON.parse(readFileSync(path, "utf8"));
        if (
            (recorded.version === 1 || recorded.version === 2) &&
            typeof recorded.input === "string" &&
            Array.isArray(recorded.outputs) &&
            recorded.outputs.length > 0 &&
            recorded.outputs.every(
                (relative) => typeof relative === "string" && relative !== "",
            )
        ) {
            return /** @type {RecordedStamp} */ (recorded);
        }
    } catch {
        // Unreadable or malformed stamp triggers a clean rebuild.
    }
    return undefined;
}

/**
 * @param {readonly string[]} outputs
 * @param {(relative: string) => boolean} [predicate]
 */
function outputsExist(outputs, predicate = () => true) {
    const selected = outputs.filter(predicate);
    if (selected.length === 0) return false;
    try {
        return selected.every((relative) =>
            statSync(join(root, "dist", relative)).isFile(),
        );
    } catch {
        return false;
    }
}

/** @param {ReturnType<typeof computeStamps>} stamps */
function canReuse(stamps) {
    if (stamps === undefined) return false;
    if (srcOnly) {
        const srcRecorded = readRecordedStamp(srcStampPath);
        if (
            srcRecorded &&
            srcRecorded.version === 2 &&
            srcRecorded.common === stamps.common &&
            srcRecorded.src === stamps.src &&
            outputsExist(srcRecorded.outputs)
        ) {
            return true;
        }
        const fullRecorded = readRecordedStamp(stampPath);
        return Boolean(
            fullRecorded &&
            fullRecorded.version === 2 &&
            fullRecorded.common === stamps.common &&
            fullRecorded.src === stamps.src &&
            outputsExist(fullRecorded.outputs, (relative) =>
                relative.startsWith("src/"),
            ),
        );
    }
    const recorded = readRecordedStamp(stampPath);
    return Boolean(
        recorded &&
        recorded.input === stamps.input &&
        outputsExist(recorded.outputs),
    );
}

/**
 * Remove emitted JS/d.ts/map files under `dist/` for TypeScript sources that
 * were deleted since the previous build.
 * @param {readonly string[]} previousSources
 * @param {readonly string[]} currentSources
 */
function pruneRemovedSourceOutputs(previousSources, currentSources) {
    const current = new Set(currentSources);
    for (const source of previousSources) {
        if (current.has(source)) continue;
        const match = /^(.+)\.(c|m)?ts$/.exec(source);
        if (!match || source.endsWith(".d.ts")) continue;
        const stem = match[1];
        const variant = match[2] ?? "";
        for (const suffix of [
            `.${variant}js`,
            `.${variant}js.map`,
            `.d.${variant}ts`,
            `.d.${variant}ts.map`,
        ]) {
            rmSync(join(root, "dist", `${stem}${suffix}`), { force: true });
        }
    }
}

/**
 * @param {string} scriptOrBin
 * @param {string[]} args
 */
function run(scriptOrBin, args) {
    const result = spawnSync(process.execPath, [scriptOrBin, ...args], {
        stdio: "inherit",
        cwd: root,
        windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}

const stamps = computeStamps();
if (!force && canReuse(stamps)) {
    console.log("build: dist is up to date (skipped clean + tsc).");
    process.exit(0);
}

withDistWriter(() => {
    if (!force && canReuse(stamps)) {
        console.log("build: dist is up to date (skipped clean + tsc).");
        return;
    }
    const targetStampPath = srcOnly ? srcStampPath : stampPath;
    const recorded = readRecordedStamp(targetStampPath);
    const canIncremental =
        !force &&
        stamps !== undefined &&
        recorded !== undefined &&
        recorded.version === 2 &&
        recorded.common === stamps.common &&
        Array.isArray(recorded.sources) &&
        outputsExist(recorded.outputs);

    if (canIncremental) {
        pruneRemovedSourceOutputs(recorded.sources ?? [], stamps.sources);
    } else if (!srcOnly) {
        run(join(root, "tools", "clean-dist.mjs"), []);
    } else {
        rmSync(join(root, "dist", "src"), { recursive: true, force: true });
        rmSync(srcBuildInfoPath, { force: true });
        rmSync(srcStampPath, { force: true });
    }

    const projectConfig =
        srcOnly && existsSync(join(root, "tsconfig.src.json"))
            ? join(root, "tsconfig.src.json")
            : join(root, "tsconfig.json");
    const buildInfoFile = srcOnly ? srcBuildInfoPath : fullBuildInfoPath;
    run(join(root, "node_modules", "@typescript", "native", "bin", "tsc"), [
        "-p",
        projectConfig,
        "--incremental",
        "--tsBuildInfoFile",
        buildInfoFile,
    ]);

    if (stamps !== undefined) {
        mkdirSync(join(root, "dist"), { recursive: true });
        const outputs = listFiles(
            srcOnly ? join(root, "dist", "src") : join(root, "dist"),
            srcOnly ? "src" : "",
            [],
        )
            .map(({ relative }) => relative)
            .filter((relative) => !STAMP_BASENAMES.has(relative))
            .sort();
        writeFileSync(
            targetStampPath,
            JSON.stringify({
                version: 2,
                input: stamps.input,
                common: stamps.common,
                src: stamps.src,
                test: stamps.test,
                sources: stamps.sources,
                outputs,
            }) + "\n",
        );
    }
});
