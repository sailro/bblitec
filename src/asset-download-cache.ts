/**
 * A content cache for downloaded assets.
 *
 * Every asset URL the corpus names is pinned — either to the upstream commit
 * this repository pins (`raw.githubusercontent.com/.../<sha>/...`) or to a
 * versioned CDN path — so the bytes behind a URL never change. Without a cache
 * each compile refetches them, which makes the corpus unbuildable whenever the
 * host is unavailable: a GitHub incident on 2026-08-17 returned HTTP 429 for
 * `assets/brdf-lut.png` and with it blocked every IBL scene, none of whose bytes
 * had changed since the previous build.
 *
 * Seedable without the network. The asset paths under a pinned commit are the
 * paths inside a clone of it, so a local clone at that commit can fill this
 * directory directly.
 *
 * Keyed by the URL's hash rather than by its path, so two scenes naming the same
 * asset through different URLs keep separate entries and a URL that changes
 * misses rather than serving stale bytes.
 */
import { createHash } from "node:crypto";
import {
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

const directory = resolve(".cache", "assets");

function entryPath(url: string): string {
    return resolve(
        directory,
        createHash("sha256").update(url).digest("hex").slice(0, 32),
    );
}

/**
 * The bytes behind a URL, from the cache when present.
 *
 * A failed request is not cached: the next build retries rather than replaying
 * an error, which is what makes a rate-limited sweep recoverable by waiting.
 */
export async function downloadCached(url: string): Promise<Uint8Array> {
    return (await downloadCachedResource(url)).bytes;
}

/**
 * The cached bytes behind a URL without touching the network; `undefined`
 * when the URL has never been fetched. This is what lets `corpus:verify
 * --offline` re-verify cache-served rows while reporting the rest as
 * unverifiable rather than failing on the first fetch.
 */
export function readCachedDownload(url: string): Uint8Array | undefined {
    const path = entryPath(url);
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
}

interface DownloadedResource {
    bytes: Uint8Array;
    contentType?: string;
}

/** The request in flight per URL: concurrent misses of one URL share it,
 *  and it leaves the map once settled, so a failure is retried. */
const inFlight = new Map<string, Promise<DownloadedResource>>();

/**
 * The same, keeping the response's content type.
 *
 * A remote glTF image can name a type the URL's extension does not, and the
 * packager refuses an image whose type it cannot determine, so the header is
 * cached beside the bytes rather than dropped. Absent for an entry seeded by
 * hand or written before this sidecar existed, which is the same state a
 * response with no header leaves.
 */
export async function downloadCachedResource(
    url: string,
): Promise<DownloadedResource> {
    const path = entryPath(url);
    if (existsSync(path)) {
        const type = existsSync(`${path}.type`)
            ? readFileSync(`${path}.type`, "utf8").trim()
            : "";
        return {
            bytes: new Uint8Array(readFileSync(path)),
            ...(type ? { contentType: type } : {}),
        };
    }
    let pending = inFlight.get(url);
    if (!pending) {
        pending = fetchAndStore(url, path, (resource) => resource).finally(() =>
            inFlight.delete(url),
        );
        inFlight.set(url, pending);
    }
    const { bytes, contentType } = await pending;
    // Each caller owns its bytes, as each cache hit does.
    return { bytes: bytes.slice(), ...(contentType ? { contentType } : {}) };
}

/** Parse a pinned download before publishing it. An online read replaces an
 * unreadable legacy entry only after the origin serves a parseable response. */
export async function readParsedDownload<T>(
    url: string,
    offline: boolean,
    parse: (bytes: Uint8Array, url: string) => T,
): Promise<T | undefined> {
    const bytes = readCachedDownload(url);
    if (bytes !== undefined) {
        try {
            return parse(bytes, url);
        } catch (error) {
            if (offline) throw error;
        }
    }
    if (offline) return undefined;
    return fetchAndStore(url, entryPath(url), (resource) =>
        parse(resource.bytes, url),
    );
}

async function fetchAndStore<T>(
    url: string,
    path: string,
    parse: (resource: DownloadedResource) => T,
): Promise<T> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to download ${url}: HTTP ${response.status}.`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("content-type")?.split(";", 1)[0];
    let result: T;
    try {
        result = parse({ bytes, ...(contentType ? { contentType } : {}) });
    } catch (error) {
        // An origin that retires a file often answers with a page instead.
        if (!response.redirected) throw error;
        throw new Error(
            `${url} redirects to ${response.url} (${contentType ?? "no content type"}): ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    try {
        mkdirSync(dirname(path), { recursive: true });
        storeAtomically(path, bytes);
        if (contentType) storeAtomically(`${path}.type`, contentType);
        else rmSync(`${path}.type`, { force: true });
    } catch (error) {
        // The downloaded bytes in hand are the result; a failed store-back
        // (a full disk, a permission) costs only the next build's refetch
        // -- the same non-fatal shape the bake cache takes.
        console.warn(
            `asset cache: could not store ${url}: ${
                error instanceof Error ? error.message : String(error)
            }`,
        );
    }
    return result;
}

/**
 * Temp-file-plus-rename, the same rename-race discipline as the bake
 * cache: the directory is shared between checkouts (worktree junctions)
 * and between concurrently running builds, so a reader must never observe
 * a half-written entry. Both writers of one URL carry the same pinned
 * bytes, so whichever rename lands is correct.
 */
function storeAtomically(path: string, content: Uint8Array | string): void {
    const temporary = `${path}.${process.pid}-${Date.now()}.tmp`;
    writeFileSync(temporary, content);
    try {
        renameSync(temporary, path);
    } catch {
        // A concurrent writer won the rename on Windows; its bytes are
        // this URL's bytes, so keep them and drop the temporary.
        rmSync(temporary, { force: true });
    }
}
