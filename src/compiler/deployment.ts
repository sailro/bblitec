import { isAbsolute, relative, resolve, sep } from "node:path";

export interface DeploymentOptions {
    /** Local directory served at the deployment URL. */
    publicDir?: string;
    /** Explicitly mirror `publicDir` for unresolved runtime asset URLs (`--mirror-public-dir`). */
    mirrorPublicDir?: boolean;
    /**
     * Absolute HTTP(S) URL that serves the public directory's contents:
     * a root-relative asset no public directory holds loads from beneath it.
     */
    publicUrl?: string;
    /** Absolute HTTP(S) URL of the application's base directory. */
    siteUrl?: string;
    /** Explicit client-visible build strings; absent custom keys are undefined. */
    environment?: Readonly<Record<string, string>>;
}

export function deploymentEnvironment(
    options: DeploymentOptions,
): Readonly<Record<string, string>> {
    const entries = Object.entries(options.environment ?? {});
    for (const [name, value] of entries) {
        if (
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
            typeof value !== "string"
        ) {
            throw new Error(
                "Build environment entries require identifier names and string values.",
            );
        }
        if (["BASE_URL", "MODE", "PROD", "DEV", "SSR"].includes(name)) {
            throw new Error(
                `Build environment '${name}' is a built-in deployment constant.`,
            );
        }
    }
    return Object.freeze(Object.fromEntries(entries));
}

export function deploymentUrl(options: DeploymentOptions): URL {
    const url = new URL(options.siteUrl ?? "http://localhost/");
    if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    ) {
        throw new Error(
            "The deployment URL must be an HTTP(S) base URL without credentials, a query, or a fragment.",
        );
    }
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url;
}

/** The page's search and whether the program reads it at run time. */
export interface PageSearchOptions {
    readonly search: string;
    /** Reached navigation makes location.search observable across reloads. */
    readonly runtimeLocationSearch?: boolean;
}

/** The `location` properties generation knows: the deployment URL's. */
const LOCATION_PROPERTIES = [
    "origin",
    "href",
    "pathname",
    "search",
    "hash",
    "host",
    "hostname",
    "port",
    "protocol",
] as const;
export type LocationProperty = (typeof LOCATION_PROPERTIES)[number];

/** The `location` property a name is, or undefined. */
export function locationProperty(name: string): LocationProperty | undefined {
    return LOCATION_PROPERTIES.find((property) => property === name);
}

/**
 * `location[property]` at generation: the deployment URL with the page's
 * search; undefined for the search and the href where the program reads
 * its search at run time (`runtimeLocationSearch`).
 */
export function deploymentLocation(
    options: DeploymentOptions & PageSearchOptions,
    property: LocationProperty,
): string | undefined {
    if (
        options.runtimeLocationSearch &&
        (property === "search" || property === "href")
    )
        return undefined;
    const url = deploymentUrl(options);
    url.search = options.search;
    return url[property];
}

/**
 * A module's own URL in the native package: its public root. Native
 * packaging resolves a module-relative asset as the logical public-root path,
 * not the browser bundle URL, so a URL a module builds against its own URL
 * (`new URL(path, import.meta.url)`) is read against this root.
 */
export const nativeModuleUrl = "https://bblite.invalid/";
const nativeModuleOrigin = new URL(nativeModuleUrl).origin;

/**
 * `new URL(path, import.meta.url)` as the package resolves it: the
 * root-relative path beneath the module's public root (after the module
 * helper's own path `replacements`), or the absolute URL `path` already is.
 * An invalid input has no folded value: the runtime constructor must throw at its call.
 */
export function moduleRelativeUrl(
    path: string,
    replacements: readonly (readonly [string | RegExp, string])[] = [],
): string | undefined {
    const url = URL.parse(path, nativeModuleUrl);
    if (!url) return undefined;
    for (const [search, replacement] of replacements) {
        url.pathname = url.pathname.replace(search, replacement);
    }
    return url.origin === nativeModuleOrigin
        ? `${url.pathname}${url.search}${url.hash}`
        : url.href;
}

/**
 * A URL a run at generation built against a module's own
 * (`nativeModuleUrl`), as the package names it (`moduleRelativeUrl`);
 * another string is itself.
 */
export function packagedModuleUrl(url: string): string {
    return url.startsWith(nativeModuleUrl)
        ? (moduleRelativeUrl(url) ?? url)
        : url;
}

/**
 * A URL as a packaged document names its file: an absolute URL on the
 * deployment's origin is its root-relative path, as the browser loads the
 * same file for both; any other URL is itself.
 */
export function deploymentDocumentUrl(
    url: string,
    options: DeploymentOptions,
): string {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        // A relative URL is already the document's own.
        return url;
    }
    return parsed.origin === deploymentUrl(options).origin &&
        !parsed.username &&
        !parsed.password
        ? `${parsed.pathname}${parsed.search}${parsed.hash}`
        : url;
}

/**
 * The absolute URL a fetch of `source` from the deployment requests:
 * resolved against it, fragment removed (a fetch never sends one). A
 * packaged response answers as, and is found by, this URL.
 */
export function packagedResponseUrl(
    options: DeploymentOptions,
    source: string,
): string {
    const url = new URL(source, deploymentUrl(options));
    url.hash = "";
    return url.href;
}

/** The public URL as a directory URL; anything but a plain HTTP(S) URL refuses. */
export function deploymentPublicUrl(publicUrl: string): string {
    const url = URL.canParse(publicUrl) ? new URL(publicUrl) : undefined;
    if (
        !url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    ) {
        throw new Error(
            "The public URL must be an absolute HTTP(S) URL without credentials, a query, or a fragment.",
        );
    }
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.href;
}

/**
 * A root-relative URL beneath the application's base, served from the public
 * URL: the path below the base is appended as written, so the served URL
 * names the same file the public directory would.
 */
export function deploymentPublicAsset(
    source: string,
    options: DeploymentOptions,
): string | undefined {
    if (!options.publicUrl || !source.startsWith("/")) return undefined;
    const base = deploymentUrl(options).pathname;
    return source.startsWith(base)
        ? deploymentPublicUrl(options.publicUrl) + source.slice(base.length)
        : undefined;
}

/** Map URLs beneath the application's base to its public files. */
export function deploymentAssetSource(
    source: string,
    options: DeploymentOptions,
): string | undefined {
    if (!options.publicDir || (isAbsolute(source) && !source.startsWith("/")))
        return undefined;
    const base = deploymentUrl(options);
    const url = new URL(source, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname))
        return undefined;
    const directory = resolve(options.publicDir);
    const target = resolve(
        directory,
        decodeURIComponent(url.pathname.slice(base.pathname.length)),
    );
    const path = relative(directory, target);
    if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) {
        throw new Error(
            "The asset URL escapes the configured public directory.",
        );
    }
    return target;
}
