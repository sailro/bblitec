import type { LoweringServices } from "./lowering-services.js";
import { localAssetPath } from "../asset-source.js";
import { readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

import { readAssetBytesSync } from "./asset-bytes-sync.js";
import { canonicalLocalAssetSource, resolveBundledAsset } from "./assets.js";
import {
    deploymentAssetSource,
    deploymentUrl,
    packagedResponseUrl,
} from "./deployment.js";

export interface StaticFetchContext extends Pick<
    LoweringServices,
    | "options"
    | "compileValue"
    | "unwrap"
    | "cppString"
    | "libraryGlobal"
    | "assetRegistry"
    | "reachFeature"
    | "propertyName"
    | "fail"
    | "checker"
    | "sourceFiles"
> {}

export function readablePackagedAsset(
    context: Pick<StaticFetchContext, "options">,
    source: string,
): boolean {
    const local = localAssetPath(source, resolve(context.options.fileName));
    if (local)
        return statSync(local, { throwIfNoEntry: false })?.isFile() ?? false;
    try {
        readAssetBytesSync(source, context.options.fileName);
        return true;
    } catch {
        return false;
    }
}

/** A packaged candidate a fetch selects by its key. */
export interface PackagedFetchCandidate {
    readonly key: string;
    readonly logicalSource: string;
    readonly output: string;
}

/**
 * The packaged candidate a run-time fetch of a URL generation knows
 * selects: its file, packaged as binary, keyed by the URL; no output where
 * the deployment's public directory holds no file there, which rejects when
 * fetched, as a URL outside the package does.
 */
export function packagedFetchCandidate(
    context: Pick<StaticFetchContext, "assetRegistry" | "options">,
    logicalSource: string,
): PackagedFetchCandidate {
    const source = resolveBundledAsset(
        logicalSource,
        context.options.fileName,
        context.options,
    );
    const missing =
        deploymentAssetSource(logicalSource, context.options) === source &&
        !readablePackagedAsset(context, source);
    return {
        key: logicalSource,
        logicalSource,
        output: missing
            ? ""
            : context.assetRegistry.registerAsset(source, "binary").output,
    };
}

/**
 * `bbl::pal::fetch_packaged` of the candidate `selected` names, among
 * `candidates` (`PackagedFetchEntry`): a promise of the owned response.
 */
export function packagedFetchCpp(
    context: Pick<StaticFetchContext, "cppString" | "options">,
    selected: string,
    candidates: readonly PackagedFetchCandidate[],
): string {
    const entries = candidates.map(({ key, logicalSource, output }) =>
        packagedFetchEntry(context, key, logicalSource, output),
    );
    return `bbl::pal::fetch_packaged(${selected}, std::array<bbl::pal::PackagedFetchEntry, ${entries.length}>{{${entries.join(", ")}}})`;
}

/**
 * One packaged candidate (`PackagedFetchEntry`): the key a site selects it
 * by, the absolute URL a fetch of `requested` answers as, and its output.
 */
function packagedFetchEntry(
    context: Pick<StaticFetchContext, "cppString" | "options">,
    key: string,
    requested: string,
    output: string,
): string {
    return `bbl::pal::PackagedFetchEntry{${context.cppString(key)}, ${context.cppString(packagedResponseUrl(context.options, requested))}, ${context.cppString(output)}}`;
}

/** Each packaged asset as the response (`PackagedFetchEntry`) a fetch of its URL, as `spell` requests it, answers. */
export function packagedResponseEntries(
    context: Pick<StaticFetchContext, "cppString" | "options">,
    assets: readonly {
        readonly logicalSource: string;
        readonly output: string;
    }[],
    spell: (url: string) => string = (url) => url,
): string[] {
    return assets.map(({ logicalSource, output }) => {
        const requested = spell(logicalSource);
        return packagedFetchEntry(context, requested, requested, output);
    });
}

/**
 * The realm's registration of a packaged-responses table, `table` naming a
 * static array of `PackagedFetchEntry` (the realm keeps a view of it), so
 * the fetches of its URLs read the package.
 */
export function packagedResponsesRegistrationCpp(
    context: Pick<StaticFetchContext, "cppString" | "options">,
    table: string,
): string {
    return `bbl::pal::register_packaged_responses(${context.cppString(deploymentUrl(context.options).href)}, &bbl::asset_path, ${table})`;
}

/**
 * The readable files of the local directory a URL prefix generation knows
 * names (`fetch(BASE + name)`), limited to what `accepts`, each by its
 * name under the prefix and the URL a fetch of it requests: the closed set
 * a run-time name selects among. Undefined for a prefix naming no local
 * directory (a network one); a refusal for one holding no readable file.
 */
export function packagedDirectory(
    context: Pick<StaticFetchContext, "options">,
    logicalPrefix: string,
    accepts: (source: string) => boolean,
):
    | {
          readonly files: readonly {
              readonly key: string;
              readonly logicalSource: string;
              readonly file: string;
          }[];
      }
    | { readonly refusal: string }
    | undefined {
    const logicalBase = logicalPrefix.endsWith("/")
        ? logicalPrefix
        : `${logicalPrefix}/`;
    const resolvedBase = resolveBundledAsset(
        logicalBase,
        context.options.fileName,
        context.options,
    );
    // Deployment URLs may resolve to public files; other network prefixes
    // still cannot supply a closed directory of packaged assets.
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(resolvedBase)) return undefined;
    const directory = resolve(
        dirname(resolve(context.options.fileName)),
        resolvedBase,
    );
    let files: string[];
    try {
        files = listFiles(directory)
            .filter(
                (file) =>
                    accepts(file) &&
                    readablePackagedAsset(
                        context,
                        canonicalLocalAssetSource(
                            file,
                            context.options.fileName,
                        ),
                    ),
            )
            .sort();
    } catch (error: unknown) {
        return {
            refusal: `Dynamic fetch base '${logicalBase}' is not a readable local asset directory: ${
                error instanceof Error ? error.message : String(error)
            }`,
        };
    }
    if (files.length === 0)
        return {
            refusal: `Dynamic fetch base '${logicalBase}' contains no files.`,
        };
    return {
        files: files.map((file) => {
            const key = relative(directory, file).split(sep).join("/");
            return { key, logicalSource: `${logicalBase}${key}`, file };
        }),
    };
}

/**
 * The packaged-asset path the `std::string` `keyCpp` selects among the
 * `(key, output)` string pairs `tableCpp` holds, an unknown key throwing.
 */
export function packagedAssetLookupCpp(
    tableCpp: string,
    keyCpp: string,
): string {
    return (
        `([&](const std::string& key) -> std::string { ` +
        `std::string_view suffix = key; ` +
        `if (key.starts_with("http://") || key.starts_with("https://")) { ` +
        `const auto slash = key.find('/', key.find("://") + 3); ` +
        `if (slash != std::string::npos) suffix = std::string_view(key).substr(slash); ` +
        `} ` +
        `for (const auto& [source, output] : ${tableCpp}) ` +
        `if (source == key || source == suffix) return bbl::asset_path(std::string(output)); ` +
        `throw std::runtime_error("Unknown packaged asset: " + key); ` +
        `})(${keyCpp})`
    );
}

/** `entries` as an inline table for `packagedAssetLookupCpp`, where no shared constant holds them. */
export function packagedAssetTableCpp(
    entries: readonly { readonly key: string; readonly output: string }[],
    cppString: (value: string) => string,
): string {
    return `std::array<std::pair<std::string_view, std::string_view>, ${entries.length}>{{${entries
        .map(({ key, output }) => `{${cppString(key)}, ${cppString(output)}}`)
        .join(", ")}}}`;
}

/** Recursively lists all files under `directory` (sorted for deterministic output). */
export function listFiles(directory: string): string[] {
    const result: string[] = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = resolve(directory, entry.name);
        if (entry.isDirectory()) {
            result.push(...listFiles(path));
        } else if (entry.isFile()) {
            result.push(path);
        }
    }
    return result.sort();
}

/**
 * The file a packaged response's bytes come from, resolved: a registered
 * source is entry-relative, and registering it again must not read it as a
 * URL beneath the deployment's base.
 */
function fetchedFile(
    context: Pick<LoweringServices, "options">,
    source: string,
): string {
    return localAssetPath(source, context.options.fileName) ?? source;
}

/** The file a packaged fetch of `logicalSource` serves, as its bytes are read at generation. */
export function packagedFetchedFile(
    context: Pick<LoweringServices, "options">,
    logicalSource: string,
): string {
    return fetchedFile(
        context,
        resolveBundledAsset(
            logicalSource,
            context.options.fileName,
            context.options,
        ),
    );
}
