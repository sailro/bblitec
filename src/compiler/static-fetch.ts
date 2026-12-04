import { EmissionMap } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import { localAssetPath } from "../asset-source.js";
// Closed asset discovery serves both generation-time inputs and owned fetch
// responses in asynchronous realms. Other asset consumers retain native paths.
import ts from "typescript";
import { readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

import { readAssetBytesSync } from "./asset-bytes-sync.js";
import { canonicalLocalAssetSource, resolveBundledAsset } from "./assets.js";
import {
    deploymentAssetSource,
    deploymentUrl,
    packagedResponseUrl,
} from "./deployment.js";
import { assetUrlDomain } from "./asset-url-domain.js";
import { isStringValue, type CompileAsset, type Value } from "./types.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { unlessRefused } from "./compile-error.js";

export interface StaticFetchContext extends Pick<
    LoweringServices,
    | "options"
    | "compileValue"
    | "unwrap"
    | "compileStringLiteral"
    | "staticAssetUrlCandidates"
    | "cppString"
    | "bindings"
    | "libraryGlobal"
    | "assetRegistry"
    | "reachJsData"
    | "reachFeature"
    | "dataLowerer"
    | "probeEmission"
    | "propertyName"
    | "fail"
    | "checker"
    | "sourceFiles"
    | "inlinedCallArgument"
    | "inlinedParameterArgument"
    | "runCallOverHeldData"
> {}

/**
 * Packages the finite local files a runtime string may select and returns a
 * closed native path lookup. Consumers choose the manifest kind and may limit
 * the reached directory to the file formats they can actually decode.
 */
export function compileDynamicPackagedAsset(
    context: StaticFetchContext,
    expression: ts.Expression,
    kind: CompileAsset["kind"],
    accepts: (source: string) => boolean = () => true,
): Value | undefined {
    const discovery = discoverPackagedAssets(
        context,
        expression,
        registerAs(context, kind),
        accepts,
    );
    return discovery && packagedAssetFetch(context, expression, discovery);
}

/** One packaged file a URL expression may select. */
export interface PackagedUrlAsset {
    /** The URL as the program spells it. */
    readonly logicalSource: string;
    /** The packaged output path. */
    readonly output: string;
    /** The source file, for a consumer reading its bytes at generation. */
    readonly file: string;
}

/**
 * Packages one discovered file and returns its output path: `source` is the
 * file as the asset registry resolves it, `logicalSource` the URL selecting it.
 */
export type PackagedAssetRegistration = (
    source: string,
    logicalSource: string,
) => string;

/** Packages each discovered file as `kind` under the registry's output path. */
function registerAs(
    context: StaticFetchContext,
    kind: CompileAsset["kind"],
): PackagedAssetRegistration {
    return (source) => context.assetRegistry.registerAsset(source, kind).output;
}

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

/** The closed set of packaged files a runtime URL selects among. */
interface PackagedDiscovery {
    /** Each file, under the key the selection matches. */
    readonly assets: readonly (PackagedUrlAsset & { readonly key: string })[];
    /** The runtime key: the whole URL, or the part after a directory prefix. */
    readonly selected: Value;
    /** The whole selected URL. */
    readonly url: Value;
}

/** A runtime URL's packaged files: a directory under a known prefix, else a candidate table. */
function discoverPackagedAssets(
    context: StaticFetchContext,
    expression: ts.Expression,
    register: PackagedAssetRegistration,
    accepts: (source: string) => boolean,
    unpackaged?: (url: string) => boolean,
): PackagedDiscovery | undefined {
    return (
        context.probeEmission(() =>
            discoverPackagedDirectory(context, expression, register, accepts),
        ) ??
        context.probeEmission(() =>
            discoverPackagedCandidates(
                context,
                expression,
                register,
                accepts,
                unpackaged,
            ),
        )
    );
}

/**
 * Whether generation knows the text a runtime read holds (a field of an
 * unwritten module constant read through a stored copy): that URL is the
 * one its load names, not a selection among candidates.
 */
function generationKnownText(
    context: StaticFetchContext,
    expression: ts.Expression,
): boolean {
    return (
        unlessRefused(() =>
            context.probeEmission(
                () => context.compileStringLiteral(expression),
                () => false,
            ),
        ) !== undefined
    );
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
 * fetched, as a URL outside the package does. Both pipelines read it.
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

/** A discovery as a fetch response whose bytes a native path lookup reads. */
function packagedAssetFetch(
    context: StaticFetchContext,
    expression: ts.Expression,
    { assets, selected }: PackagedDiscovery,
): Value {
    context.reachJsData();
    return {
        kind: "static-fetch-response",
        cpp: "",
        nativeCompanionCaptures: {
            dynamicAssetPathCpp: selected.nativeCaptures ?? [],
        },
        packagedSources: assets.map(({ file }) => file),
        dynamicAssetPathCpp: packagedAssetLookup(
            context,
            assets,
            expression,
            selected.cpp,
        ),
    };
}

/**
 * The packaged files a URL expression may select, each registered as `kind`:
 * the one a generation-known URL names, or the closed candidate set a
 * runtime URL's inference finds (a candidate table, or a directory under a
 * known prefix), limited to what `accepts`. `selected` is the compiled URL;
 * a generation-known URL `accepts` rejects selects no asset.
 */
export function packagedUrlAssets(
    context: StaticFetchContext,
    expression: ts.Expression,
    kind: CompileAsset["kind"] | PackagedAssetRegistration,
    accepts: (source: string) => boolean,
    unpackaged?: (url: string) => boolean,
): { assets: readonly PackagedUrlAsset[]; selected: Value } | undefined {
    const register =
        typeof kind === "function" ? kind : registerAs(context, kind);
    const discovery = discoverPackagedAssets(
        context,
        expression,
        register,
        accepts,
        unpackaged,
    );
    if (discovery)
        return {
            assets: discovery.assets.map(({ logicalSource, output, file }) => ({
                logicalSource,
                output,
                file,
            })),
            selected: discovery.url,
        };
    const selected = context.compileValue(expression);
    if (selected.staticString === undefined) return undefined;
    const source = resolveBundledAsset(
        selected.staticString,
        context.options.fileName,
        context.options,
    );
    // A generation-known URL the consumer does not accept packages nothing.
    if (!accepts(source) || !readablePackagedAsset(context, source))
        return { assets: [], selected };
    return {
        assets: [
            {
                logicalSource: selected.staticString,
                output: register(source, selected.staticString),
                file: source,
            },
        ],
        selected,
    };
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
 * Packages a finite set of module-relative asset URLs for a runtime selection.
 * Demos commonly put immutable asset URLs in descriptor tables, collect a
 * reached subset in a Set, and fetch the selected string later. The native
 * lookup stays closed: only generation-known, readable files are packaged and
 * every other runtime key throws.
 */
function discoverPackagedCandidates(
    context: StaticFetchContext,
    expression: ts.Expression,
    register: PackagedAssetRegistration,
    accepts: (source: string) => boolean,
    unpackaged?: (url: string) => boolean,
): PackagedDiscovery | undefined {
    // An optional slot TypeScript narrows present is its string.
    const compiled = context.dataLowerer.narrowOptional(
        context.compileValue(expression),
        expression,
    );
    // A string-literal union is stored as its enum: the key is its spelling.
    const selected =
        compiled.kind === "data" && compiled.dataType?.kind === "enum"
            ? context.dataLowerer.leafValue(
                  context.dataLowerer.compileKnownValueForSink(
                      compiled,
                      { kind: "string" },
                      expression,
                  ),
                  { kind: "string" },
              )
            : compiled;
    if (
        selected.staticString !== undefined ||
        !isStringValue(selected) ||
        generationKnownText(context, expression)
    ) {
        return undefined;
    }
    const domain = assetUrlDomain(context, expression, unpackaged);
    const discovered = (domain ?? context.staticAssetUrlCandidates())
        .flatMap((logicalSource) => {
            const source = resolveBundledAsset(
                logicalSource,
                context.options.fileName,
                context.options,
            );
            if (readablePackagedAsset(context, source))
                return [{ logicalSource, source }];
            // The browser fetches a remote candidate; natively only its
            // packaged bytes exist, so one generation cannot read refuses.
            if (domain && isRemoteCandidate(context, logicalSource))
                context.fail(
                    expression,
                    `Packaged URL provenance: candidate '${logicalSource}' is a remote file generation cannot read.`,
                );
            if (domain) return [];
            const directory = resolve(
                dirname(resolve(context.options.fileName)),
                source,
            );
            try {
                const logicalBase = logicalSource.endsWith("/")
                    ? logicalSource
                    : `${logicalSource}/`;
                return listFiles(directory)
                    .map((file) => ({
                        logicalSource:
                            logicalBase +
                            relative(directory, file).split(sep).join("/"),
                        // Keep the resolved file until registration canonicalizes
                        // it; an entry-relative path is still a deployment URL.
                        source: file,
                    }))
                    .filter(
                        ({ source }) =>
                            accepts(source) &&
                            readablePackagedAsset(context, source),
                    );
            } catch {
                return [];
            }
        })
        .filter(({ source }) => accepts(source));
    const candidates = new EmissionMap<
        string,
        { logicalSource: string; source: string }
    >();
    for (const candidate of discovered) {
        if (!candidates.has(candidate.logicalSource)) {
            candidates.set(candidate.logicalSource, candidate);
        }
    }
    if (candidates.size === 0) return undefined;
    return {
        assets: [...candidates.values()].map(({ logicalSource, source }) => ({
            key: logicalSource,
            logicalSource,
            output: register(source, logicalSource),
            file: source,
        })),
        selected,
        url: selected,
    };
}

/** An absolute HTTP(S) URL of another origin than the deployment's. */
function isRemoteCandidate(
    context: StaticFetchContext,
    source: string,
): boolean {
    if (!/^https?:[/][/]/i.test(source)) return false;
    try {
        return new URL(source).origin !== deploymentUrl(context.options).origin;
    } catch {
        return false;
    }
}

/**
 * Packages a closed local directory for `fetch(BASE + runtimeName)`. The
 * generated lookup maps the source's relative name to the deterministic
 * packaged filename; consumers such as audio decode receive the resolved
 * native path without adding a network fetcher.
 */
function discoverPackagedDirectory(
    context: StaticFetchContext,
    expression: ts.Expression,
    register: PackagedAssetRegistration,
    accepts: (source: string) => boolean,
): PackagedDiscovery | undefined {
    const unwrapped = context.unwrap(expression);
    let logicalPrefix: string | undefined;
    let suffix: Value | undefined;
    let prefixNode: ts.Node = unwrapped;
    if (
        ts.isBinaryExpression(unwrapped) &&
        unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
        const prefix = context.compileValue(unwrapped.left);
        logicalPrefix = prefix.staticString;
        suffix = context.compileValue(unwrapped.right);
        prefixNode = unwrapped.left;
    } else if (ts.isTemplateExpression(unwrapped)) {
        let prefix = unwrapped.head.text;
        for (const [index, span] of unwrapped.templateSpans.entries()) {
            const value = context.compileValue(span.expression);
            if (value.staticString !== undefined) {
                prefix += value.staticString + span.literal.text;
                continue;
            }
            if (
                index !== unwrapped.templateSpans.length - 1 ||
                span.literal.text.length !== 0
            ) {
                return undefined;
            }
            logicalPrefix = prefix;
            suffix = value;
            prefixNode = unwrapped;
        }
    } else {
        return undefined;
    }
    if (
        logicalPrefix === undefined ||
        !suffix ||
        suffix.staticString !== undefined
    )
        return undefined;
    if (!isStringValue(suffix)) {
        return undefined;
    }
    const found = packagedDirectory(context, logicalPrefix, accepts);
    if (!found) return undefined;
    if ("refusal" in found) return context.fail(prefixNode, found.refusal);
    const assets = found.files.map(({ key, logicalSource, file }) => ({
        key,
        logicalSource,
        output: register(logicalSource, logicalSource),
        file,
    }));
    return {
        assets,
        selected: suffix,
        // The whole URL: the known prefix, then the selected suffix.
        url: {
            ...suffix,
            cpp: `(std::string(${context.cppString(logicalPrefix)}) + ${suffix.cpp})`,
        },
    };
}

/**
 * The readable files of the local directory a URL prefix generation knows
 * names (`fetch(BASE + name)`), limited to what `accepts`, each by its
 * name under the prefix and the URL a fetch of it requests: the closed set
 * a run-time name selects among. Undefined for a prefix naming no local
 * directory (a network one); a refusal for one holding no readable file.
 * Both pipelines package it.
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
 * The packaged-asset path a dynamic fetch site selects by key.
 *
 * The key-to-output table is one namespace-scope constant per distinct
 * asset set, shared by every site that fetches from it. Its entries are
 * immutable literals, so every realm reads the same table without owning
 * a JS object on another thread; each site keeps only the lookup loop.
 */
function packagedAssetLookup(
    context: StaticFetchContext,
    entries: readonly { key: string; output: string }[],
    node: ts.Node,
    keyCpp: string,
): string {
    const table = context.dataLowerer.stringPairTable(
        "packaged_asset_paths",
        entries.map(({ key, output }) => [key, output] as const),
        node,
    );
    return packagedAssetLookupCpp(table, keyCpp);
}

/**
 * The packaged-asset path the `std::string` `keyCpp` selects among the
 * `(key, output)` string pairs `tableCpp` holds, an unknown key throwing.
 * Both pipelines spell it.
 */
export function packagedAssetLookupCpp(
    tableCpp: string,
    keyCpp: string,
): string {
    return (
        `([&](const std::string& key) -> std::string { ` +
        `for (const auto& [source, output] : ${tableCpp}) ` +
        `if (source == key) return bbl::asset_path(std::string(output)); ` +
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

function listFiles(directory: string): string[] {
    const result: string[] = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = resolve(directory, entry.name);
        if (entry.isDirectory()) {
            result.push(...listFiles(path));
        } else if (entry.isFile()) {
            result.push(path);
        }
    }
    return result;
}

export function staticFetchProperty(
    owner: Value,
    property: string,
): Value | undefined {
    if (owner.kind !== "static-fetch-response") return undefined;
    // An owned packaged response (an application realm's) has headers and a body stream.
    if (property === "headers" || property === "body")
        throw new ApplicationRealmRequired();
    if (property === "ok") {
        return { kind: "boolean", cpp: "true" };
    }
    if (property === "status") {
        return { kind: "number", cpp: "200.0f", staticNumber: 200 };
    }
    return undefined;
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

/**
 * What a fresh `arrayBuffer()` read of an owned packaged response yields:
 * its one served file's bytes (`packagedBodySource`), as a generation-time
 * response's read does.
 */
export function packagedBodyRead(
    context: Pick<LoweringServices, "options">,
    read: ts.CallExpression,
    body: string,
): NonNullable<Value["fetchedBytes"]> {
    return { expression: read, sources: [packagedFetchedFile(context, body)] };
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
