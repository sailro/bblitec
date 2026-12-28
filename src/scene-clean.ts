import { spawnSync } from "node:child_process";
import {
    oldNativeCacheEntries,
    oldResultCacheEntries,
    pruneNativeCache,
    pruneResultCache,
} from "./native-cache-clean.js";
import { existsSync, lstatSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { artifactDirectory, isOwnedArtifact } from "./tooling/artifacts.js";
import { listFiles } from "./tooling/records.js";
import { scenes } from "./scene-registry.js";
import {
    buildTreeOwnership,
    ownedGeneratedDirectories,
} from "./scene-trees.js";
import { vcpkgInstallDirectory } from "./vcpkg-install.js";

/**
 * `scene -- clean`: disk hygiene over what this checkout owns.
 *
 * `--orphans` deletes the build trees under `native/` and the top-level
 * entries under `generated/` that no registry entry owns — a corpus
 * sweep or a deregistered scene leaves trees nothing will ever build
 * again, and the shader sweep still processes the generated strays. The
 * ownership rule is the registry's, extended by the trees the registry
 * implies (`scene-trees.ts`). `--all` additionally removes the
 * OWNED build trees (a full native rebuild); owned `generated/`
 * directories are never touched — they are compiler output, not build
 * state.
 *
 * `--report` lists what the deletions would touch and the duplicated
 * payloads no deletion targets by default: every build tree of this
 * checkout and of every linked worktree, the precompiled headers and the
 * DLL copies inside the owned trees, and the `artifacts/` entries no
 * tool owns (`ARTIFACT_ROOTS`). `--pch` and `--dlls` delete those duplicated payloads in
 * this checkout's `native/build-*` (the next build restores them; an
 * executable without its DLLs does not start until then); `--artifacts`
 * deletes the unowned `artifacts/` entries. Nothing outside
 * `native/build-*`, `generated/` and `artifacts/` is ever deleted, and a
 * junction or symbolic link is never followed nor removed.
 * `--orphans`, `--all` and `--artifacts` also prune native cache support
 * inputs unused by configure for `--cache-days` (30 by default).
 */
interface CleanOptions {
    orphans: boolean;
    all: boolean;
    report: boolean;
    dlls: boolean;
    pch: boolean;
    artifacts: boolean;
    cacheDays: number;
}

function isLink(path: string): boolean {
    try {
        return lstatSync(path).isSymbolicLink();
    } catch {
        return false;
    }
}

/** Bytes under a directory, never following links; a file that vanished
 *  mid-walk counts nothing. */
function directorySize(path: string): number {
    let total = 0;
    for (const file of listFiles(path, { skipUnreadable: true })) {
        try {
            total += statSync(file).size;
        } catch {
            // Deleted by another process between the walk and the stat.
        }
    }
    return total;
}

/** Files under a directory whose name matches `test`, never following links. */
function findFiles(path: string, test: (name: string) => boolean): string[] {
    return listFiles(path, { skipUnreadable: true }).filter((file) =>
        test(basename(file)),
    );
}

const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(2)} GB`;

function buildTreesUnder(nativeRoot: string): string[] {
    if (!existsSync(nativeRoot)) return [];
    return readdirSync(nativeRoot, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                !entry.isSymbolicLink() &&
                entry.name.startsWith("build-"),
        )
        .map((entry) => resolve(nativeRoot, entry.name));
}

/** The native roots of every linked worktree, this checkout excluded. */
function worktreeNativeRoots(): string[] {
    const here = resolve(".");
    const roots: string[] = [];
    try {
        const listing = spawnSync("git", ["worktree", "list", "--porcelain"], {
            encoding: "utf8",
            windowsHide: true,
        });
        if (listing.status === 0) {
            for (const line of listing.stdout.split(/\r?\n/)) {
                if (!line.startsWith("worktree ")) continue;
                const path = resolve(line.slice("worktree ".length));
                if (path !== here) roots.push(resolve(path, "native"));
            }
        }
    } catch {
        // No git: only the .claude worktrees below are visible.
    }
    const claudeWorktrees = resolve(".claude", "worktrees");
    if (existsSync(claudeWorktrees)) {
        for (const entry of readdirSync(claudeWorktrees, {
            withFileTypes: true,
        })) {
            if (!entry.isDirectory()) continue;
            const root = resolve(claudeWorktrees, entry.name, "native");
            if (!roots.includes(root)) roots.push(root);
        }
    }
    return roots.filter((root) => existsSync(root));
}

// CMake's own precompiled headers, and the object clang-cl's shared one is
// (bblite_shared_pch, native/native-header-cache.cmake).
const isPchFile = (name: string): boolean =>
    /^cmake_pch\..*\.pch$|^bblite_pch-[0-9a-f]{16}\.cxx\.obj$/.test(name);

const isDllFile = (name: string): boolean =>
    name.toLowerCase().endsWith(".dll");

const VCPKG_HASHED_DIRECTORY = /^.+-([0-9a-f]{12})$/;

/**
 * Top-level `dist-*` directories left behind by interrupted or alternate
 * builds. Never includes `dist` itself, links/junctions, or any tree
 * containing the currently running script.
 */
export function strayDistDirectories(
    repoRoot = resolve("."),
    activeScript = process.argv[1],
): string[] {
    const resolvedRoot = resolve(repoRoot);
    if (!existsSync(resolvedRoot)) return [];
    const resolvedScript =
        activeScript !== undefined ? resolve(activeScript) : undefined;
    const found: string[] = [];
    for (const entry of readdirSync(resolvedRoot, { withFileTypes: true })) {
        if (
            !entry.isDirectory() ||
            entry.isSymbolicLink() ||
            !entry.name.startsWith("dist-")
        ) {
            continue;
        }
        const fullPath = resolve(resolvedRoot, entry.name);
        if (isLink(fullPath)) continue;
        if (
            resolvedScript !== undefined &&
            (resolvedScript === fullPath ||
                resolvedScript.startsWith(`${fullPath}\\`) ||
                resolvedScript.startsWith(`${fullPath}/`))
        ) {
            continue;
        }
        found.push(fullPath);
    }
    return found.sort();
}

/**
 * Superseded manifest-hash directories under `vcpkgInstalledRoot`.
 * Leaves links/junctions (shared worktree installs), non-hashed entries,
 * and every directory matching `activeHash` untouched.
 */
export function supersededVcpkgInstalls(
    vcpkgInstalledRoot: string,
    activeHash: string,
): string[] {
    if (!existsSync(vcpkgInstalledRoot) || isLink(vcpkgInstalledRoot)) {
        return [];
    }
    const superseded: string[] = [];
    for (const entry of readdirSync(vcpkgInstalledRoot, {
        withFileTypes: true,
    })) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const match = VCPKG_HASHED_DIRECTORY.exec(entry.name);
        if (match === null || match[1] === activeHash) continue;
        const fullPath = resolve(vcpkgInstalledRoot, entry.name);
        if (isLink(fullPath)) continue;
        superseded.push(fullPath);
    }
    return superseded.sort();
}

export function runClean(options: CleanOptions): void {
    const nativeCacheRoot = resolve("artifacts", "native-cache");
    const resultCacheRoots = [
        resolve(artifactDirectory("code-quality-cache")),
        resolve(artifactDirectory("native-fixture-cache")),
    ];
    if (options.cacheDays <= 0)
        throw new Error("clean: --cache-days must be a positive number.");
    if (
        !options.orphans &&
        !options.all &&
        !options.report &&
        !options.dlls &&
        !options.pch &&
        !options.artifacts
    ) {
        throw new Error(
            "clean: pass --report (list sizes, delete nothing), --orphans (delete build trees, generated/ entries, " +
                "and stray dist-* directories no registry entry owns), --all (also delete every owned build tree; owned generated/ directories always stay), " +
                "--pch / --dlls (delete the precompiled headers / DLL copies inside native/build-*; the next build restores them), " +
                "and/or --artifacts (delete unowned artifacts). --orphans, --all and --artifacts also prune superseded artifacts/vcpkg-installed/* installs, native support inputs, and result caches unused for --cache-days (default 30).",
        );
    }
    let removed = 0;
    let removedBytes = 0;
    const removeTree = (path: string, label: string): void => {
        if (isLink(path)) {
            console.log(`clean: leaving ${label} ${path} (a link)`);
            return;
        }
        console.log(`clean: removing ${label} ${path}`);
        rmSync(path, { recursive: true, force: true });
        removed += 1;
    };
    const nativeRoot = resolve("native");
    const ownsBuildTree = buildTreeOwnership(scenes);
    const generatedRoot = resolve("generated");
    const ownedGenerated = ownedGeneratedDirectories(scenes);
    const artifactsRoot = resolve("artifacts");
    const unownedArtifacts = existsSync(artifactsRoot)
        ? readdirSync(artifactsRoot, { withFileTypes: true })
              .filter(
                  (entry) =>
                      !isOwnedArtifact(entry.name) && !entry.isSymbolicLink(),
              )
              .map((entry) => resolve(artifactsRoot, entry.name))
        : [];
    const strayDists = strayDistDirectories();
    const vcpkgInstalledRoot = resolve(artifactDirectory("vcpkg-installed"));
    const activeVcpkgHash = existsSync(resolve("native", "vcpkg.json"))
        ? basename(vcpkgInstallDirectory(vcpkgInstalledRoot, "active")).slice(
              "active-".length,
          )
        : undefined;
    const supersededVcpkg =
        activeVcpkgHash !== undefined
            ? supersededVcpkgInstalls(vcpkgInstalledRoot, activeVcpkgHash)
            : [];

    if (options.report) {
        const oldCache = oldNativeCacheEntries(
            nativeCacheRoot,
            options.cacheDays,
        );
        const trees = buildTreesUnder(nativeRoot);
        let owned = 0;
        let orphan = 0;
        let pchBytes = 0;
        let pchFiles = 0;
        let dllBytes = 0;
        let dllFiles = 0;
        for (const tree of trees) {
            const size = directorySize(tree);
            if (ownsBuildTree(tree)) owned += size;
            else orphan += size;
            for (const file of findFiles(tree, isPchFile)) {
                pchFiles += 1;
                pchBytes += statSync(file).size;
            }
            for (const file of findFiles(tree, isDllFile)) {
                dllFiles += 1;
                dllBytes += statSync(file).size;
            }
        }
        console.log(`clean --report (${resolve(".")})`);
        console.log(
            `  native-cache support inputs: ${oldCache.length} expired entries, ${gigabytes(oldCache.reduce((sum, entry) => sum + entry.bytes, 0))} (unused for ${options.cacheDays} days; --orphans/--all/--artifacts)`,
        );
        for (const root of resultCacheRoots) {
            const old = oldResultCacheEntries(root, options.cacheDays);
            console.log(
                `  ${relative(".", root)}: ${old.length} expired entries, ${gigabytes(old.reduce((sum, entry) => sum + entry.bytes, 0))} (unused for ${options.cacheDays} days; --orphans/--all/--artifacts)`,
            );
        }
        console.log(
            `  native/build-*: ${trees.length} tree(s), ${gigabytes(owned + orphan)} ` +
                `(owned ${gigabytes(owned)}, orphan ${gigabytes(orphan)} in ${trees.filter((tree) => !ownsBuildTree(tree)).length})`,
        );
        console.log(
            `    precompiled headers: ${pchFiles} file(s), ${gigabytes(pchBytes)} (--pch)`,
        );
        console.log(
            `    DLL copies: ${dllFiles} file(s), ${gigabytes(dllBytes)} (--dlls)`,
        );
        for (const tree of trees.filter((tree) => !ownsBuildTree(tree))) {
            console.log(
                `    orphan: ${tree} (${gigabytes(directorySize(tree))})`,
            );
        }
        const strays = existsSync(generatedRoot)
            ? readdirSync(generatedRoot, { withFileTypes: true })
                  .map((entry) => resolve(generatedRoot, entry.name))
                  .filter((path) => !ownedGenerated.has(path))
            : [];
        console.log(
            `  generated/: ${strays.length} stray entr${strays.length === 1 ? "y" : "ies"} (--orphans)`,
        );
        for (const stray of strays)
            console.log(
                `    stray: ${stray} (${gigabytes(directorySize(stray))})`,
            );
        console.log(
            `  dist-*: ${strayDists.length} stray director${strayDists.length === 1 ? "y" : "ies"} (--orphans)`,
        );
        for (const entry of strayDists)
            console.log(
                `    stray: ${entry} (${gigabytes(directorySize(entry))})`,
            );
        for (const root of worktreeNativeRoots()) {
            const worktreeTrees = buildTreesUnder(root);
            const size = worktreeTrees.reduce(
                (total, tree) => total + directorySize(tree),
                0,
            );
            console.log(
                `  worktree ${root}: ${worktreeTrees.length} build tree(s), ${gigabytes(size)} (not touched by clean; run clean there)`,
            );
        }
        console.log(
            `  artifacts/: ${unownedArtifacts.length} unowned entr${unownedArtifacts.length === 1 ? "y" : "ies"} (--artifacts)`,
        );
        for (const entry of unownedArtifacts) {
            console.log(
                `    unowned: ${entry} (${gigabytes(directorySize(entry))})`,
            );
        }
        console.log(
            `  artifacts/vcpkg-installed/: ${supersededVcpkg.length} superseded install${supersededVcpkg.length === 1 ? "" : "s"} (--orphans/--all/--artifacts)`,
        );
        for (const entry of supersededVcpkg) {
            console.log(
                `    superseded: ${entry} (${gigabytes(directorySize(entry))})`,
            );
        }
    }
    if (options.orphans || options.all) {
        for (const tree of buildTreesUnder(nativeRoot)) {
            if (ownsBuildTree(tree)) {
                if (options.all) removeTree(tree, "owned build tree");
                continue;
            }
            if (options.orphans) removeTree(tree, "orphan build tree");
        }
        if (options.orphans && existsSync(generatedRoot)) {
            for (const entry of readdirSync(generatedRoot, {
                withFileTypes: true,
            })) {
                const path = resolve(generatedRoot, entry.name);
                if (entry.isDirectory() && ownedGenerated.has(path)) continue;
                removeTree(path, "stray generated entry");
            }
        }
        if (options.orphans) {
            for (const entry of strayDists) {
                removeTree(entry, "stray dist directory");
            }
        }
    }
    if (options.pch || options.dlls) {
        for (const tree of buildTreesUnder(nativeRoot)) {
            const files = [
                ...(options.pch ? findFiles(tree, isPchFile) : []),
                ...(options.dlls ? findFiles(tree, isDllFile) : []),
            ];
            for (const file of files) {
                removedBytes += statSync(file).size;
                rmSync(file, { force: true });
                removed += 1;
            }
        }
        if (removedBytes > 0) {
            console.log(
                `clean: removed ${gigabytes(removedBytes)} of precompiled headers and DLL copies; the next 'scene -- build' restores them.`,
            );
        }
    }
    if (options.artifacts) {
        for (const entry of unownedArtifacts)
            removeTree(entry, "unowned artifacts entry");
    }
    if (options.orphans || options.all || options.artifacts) {
        for (const entry of supersededVcpkg) {
            // Drop the install stamp first so a partial removal cannot be
            // trusted by a later configure.
            rmSync(join(entry, ".bblite-install-stamp"), { force: true });
            removeTree(entry, "superseded vcpkg install");
        }
        const pruned = pruneNativeCache(nativeCacheRoot, options.cacheDays);
        removed += pruned.length;
        if (pruned.length > 0)
            console.log(
                `clean: pruned ${pruned.length} old native support inputs (${gigabytes(pruned.reduce((sum, entry) => sum + entry.bytes, 0))}); process --cold restores them.`,
            );
        for (const root of resultCacheRoots) {
            const results = pruneResultCache(root, options.cacheDays);
            removed += results.length;
            if (results.length > 0)
                console.log(
                    `clean: pruned ${results.length} old ${relative(".", root)} entries (${gigabytes(results.reduce((sum, entry) => sum + entry.bytes, 0))}); the next run recomputes them.`,
                );
        }
    }
    console.log(
        removed === 0
            ? "clean: nothing removed."
            : `clean: removed ${removed} entr${removed === 1 ? "y" : "ies"}.`,
    );
}
