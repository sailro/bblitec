import { resolve } from "node:path";
import {
    deploymentEnvironment,
    deploymentPublicUrl,
    deploymentUrl,
} from "./deployment.js";
import type { CompileOptions, ResolvedCompileOptions } from "./types.js";

/** What every compilation of an entry resolves the same way, whichever pipeline compiles it. */
export type EntryOptions = Pick<
    ResolvedCompileOptions,
    | "readAssetBytes"
    | "fileName"
    | "title"
    | "width"
    | "height"
    | "search"
    | "initialSearch"
    | "siteUrl"
    | "environment"
    | "publicDir"
    | "mirrorPublicDir"
    | "publicUrl"
>;

/**
 * An entry's name (`fileName`), its native window (the compile options',
 * or the defaults), its page search, its deployment (site and public URLs,
 * public directory, environment) and how it reads asset bytes: the one
 * owner of their defaults.
 */
export function entryOptions(
    options: CompileOptions,
    fileName: string,
): EntryOptions {
    return {
        ...(options.readAssetBytes
            ? { readAssetBytes: options.readAssetBytes }
            : {}),
        fileName,
        title: options.title ?? "Babylon Lite Native",
        width: options.width ?? 1280,
        height: options.height ?? 720,
        search: options.search ?? "",
        ...(options.initialSearch !== undefined
            ? { initialSearch: options.initialSearch }
            : {}),
        siteUrl: deploymentUrl(options).href,
        environment: deploymentEnvironment(options),
        ...(options.publicDir ? { publicDir: resolve(options.publicDir) } : {}),
        ...(options.mirrorPublicDir ? { mirrorPublicDir: true } : {}),
        ...(options.publicUrl
            ? { publicUrl: deploymentPublicUrl(options.publicUrl) }
            : {}),
    };
}
