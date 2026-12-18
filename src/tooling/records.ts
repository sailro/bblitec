/**
 * Content identity and the one JSON record writer the tools share.
 *
 * A record is written atomically — to a temporary sibling, then renamed
 * over the target — so a reader never sees a partial file, and the
 * digests below key every reuse decision (generation, shaders, vcpkg,
 * API evidence) by bytes rather than by timestamps. The file walker is
 * the one every digest and every disk report walks with: regular files
 * only, links never followed.
 */
import { createHash } from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    statSync,
    type Stats,
    writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";

/**
 * Every regular file under `path` (or `path` itself when it is a file),
 * never following a symbolic link or junction. An unreadable directory
 * throws unless `skipUnreadable` is set — a digest that silently skipped a
 * directory would call two different trees identical; a disk report over
 * a tree another process is deleting skips what vanished instead.
 */
export function listFiles(
    path: string,
    options: { skipUnreadable?: boolean } = {},
): string[] {
    if (!existsSync(path)) return [];
    if (statSync(path).isFile()) return [path];
    const files: string[] = [];
    const stack = [path];
    while (stack.length > 0) {
        const directory = stack.pop()!;
        let entries;
        try {
            entries = readdirSync(directory, { withFileTypes: true });
        } catch (error) {
            if (options.skipUnreadable) continue;
            throw error;
        }
        for (const entry of entries) {
            const full = join(directory, entry.name);
            if (entry.isSymbolicLink()) continue;
            if (entry.isDirectory()) stack.push(full);
            else if (entry.isFile()) files.push(full);
        }
    }
    return files.sort();
}

export function hashEntries(entries: readonly string[]): string {
    return createHash("sha256").update(entries.join("\n")).digest("hex");
}

/**
 * A file's SHA-256, keyed by its size, mtime and ctime: a population run asks
 * for the same pinned sources and native headers hundreds of times in one
 * process, and reads each once. Restoring an old mtime after an edit still
 * changes the file status time.
 *
 * Two writes inside one file-system clock tick can leave both times equal.
 * Only cache a digest once both timestamps have settled.
 */
const contentDigests = new Map<
    string,
    { size: number; mtimeMs: number; ctimeMs: number; sha256: string }
>();

/** Longer than the coarsest file-system timestamp resolution (FAT's 2 s). */
const settledTimeMs = 2_000;

export function contentDigest(
    path: string,
    stat: Stats = statSync(path),
): string {
    const cached = contentDigests.get(path);
    if (
        cached &&
        cached.size === stat.size &&
        cached.mtimeMs === stat.mtimeMs &&
        cached.ctimeMs === stat.ctimeMs
    ) {
        return cached.sha256;
    }
    const sha256 = createHash("sha256")
        .update(readFileSync(path))
        .digest("hex");
    if (Date.now() - Math.max(stat.mtimeMs, stat.ctimeMs) >= settledTimeMs)
        contentDigests.set(path, {
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            ctimeMs: stat.ctimeMs,
            sha256,
        });
    else contentDigests.delete(path);
    return sha256;
}

/**
 * SHA-256 over the bytes of every file under each path, missing paths
 * included. Paths enter the digest relative to the working directory, so
 * two checkouts of the same content (a worktree beside the main tree)
 * agree on one fingerprint and one shared vcpkg install stamp.
 */
export function contentFingerprint(paths: readonly string[]): string {
    const entries: string[] = [];
    const roots = [...new Set(paths.map((path) => resolve(path)))].sort();
    for (const root of roots) {
        const rootKey = relative(process.cwd(), root).replaceAll("\\", "/");
        if (!existsSync(root)) {
            entries.push(`${rootKey}\tmissing`);
            continue;
        }
        for (const file of listFiles(root)) {
            const fileKey = relative(root, file).replaceAll("\\", "/");
            entries.push(`${rootKey}/${fileKey}\t${contentDigest(file)}`);
        }
    }
    return hashEntries(entries);
}

function metadata(stat: Stats): string {
    return `${stat.size}\t${stat.mtimeMs}`;
}

/**
 * A tool's identity without reading it: its path, size and mtime. Right
 * for an installed executable, which nothing rewrites in place; wrong for
 * a repository file, which a checkout, rebase or stash rewrites with the
 * same bytes and a new mtime (`contentIdentity`).
 */
export function toolIdentity(path: string | undefined): string {
    if (!path) return "missing";
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat ? `${resolve(path)}\t${metadata(stat)}` : "missing";
}

/** A source file's identity: its bytes, so a byte-identical checkout is the same file. */
export function contentIdentity(path: string): string {
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat ? contentDigest(path, stat) : "missing";
}

/**
 * `text` with every spelling of the checkout root `root` (either slash,
 * any case) replaced, so a key computed in one worktree matches another's.
 */
export function withoutRepositoryRoot(text: string, root: string): string {
    const spellings = [
        ...new Set([
            resolve(root),
            resolve(root).replaceAll("\\", "/"),
            resolve(root).replaceAll("/", "\\"),
        ]),
    ].map((spelling) => spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return text.replace(new RegExp(spellings.join("|"), "gi"), "<root>");
}

/**
 * One input's identity. A repository file is its bytes; a file outside the
 * repository (an installed compiler, an SDK header) is a tool, which no
 * checkout rewrites and which is too large to read for nothing.
 */
export function inputIdentity(input: string, repositoryRoot: string): string {
    const path = resolve(repositoryRoot, input);
    const inside = relative(repositoryRoot, path);
    return inside.startsWith("..") || isAbsolute(inside)
        ? toolIdentity(path)
        : contentIdentity(path);
}

/**
 * SHA-256 over file ID, size and times of every file under each root that `include`
 * accepts: whether a set of outputs is still the set a run wrote, without
 * reading them.
 */
export function metadataFingerprint(
    roots: readonly string[],
    include: (relativePath: string) => boolean,
): string {
    const entries: string[] = [];
    const uniqueRoots = [...new Set(roots.map((path) => resolve(path)))].sort();
    for (const root of uniqueRoots) {
        if (!existsSync(root)) {
            entries.push(`${root}\tmissing`);
            continue;
        }
        for (const file of listFiles(root)) {
            const path = relative(root, file).replaceAll("\\", "/");
            if (!include(path)) continue;
            const stat = statSync(file, { throwIfNoEntry: false });
            entries.push(
                `${root}/${path}\t${stat ? [metadata(stat), stat.ctimeMs, stat.ino].join("\t") : "missing"}`,
            );
        }
    }
    return hashEntries(entries);
}

/**
 * Write a JSON record atomically: a reader never sees a partial file.
 * `indent` keeps a report family's established layout.
 */
export function writeJsonRecord(
    path: string,
    value: unknown,
    indent = 2,
): void {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(value, null, indent)}\n`);
    renameWithRetry(temporary, path);
}

/** Publish a file or directory, tolerating transient Windows reader locks. */
export function renameWithRetry(
    source: string,
    target: string,
    alreadyPublished?: () => boolean,
): void {
    const deadline = performance.now() + 5000;
    let waitCell: Int32Array | undefined;
    for (;;) {
        try {
            renameSync(source, target);
            return;
        } catch (error) {
            if (alreadyPublished?.()) return;
            // Windows readers can briefly deny replacement of an open file.
            // Keep the old record intact while that handle closes.
            if (
                process.platform !== "win32" ||
                performance.now() >= deadline ||
                !(error instanceof Error) ||
                !("code" in error) ||
                (error.code !== "EPERM" &&
                    error.code !== "EACCES" &&
                    error.code !== "EBUSY")
            )
                throw error;
            waitCell ??= new Int32Array(new SharedArrayBuffer(4));
            Atomics.wait(
                waitCell,
                0,
                0,
                Math.min(50, deadline - performance.now()),
            );
        }
    }
}
