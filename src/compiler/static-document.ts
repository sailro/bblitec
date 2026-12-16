import { isRecord } from "../json-fields.js";
import { readAssetTextSync } from "./asset-bytes-sync.js";
import { packagedFetchCandidate } from "./static-fetch.js";
import { resolveBundledAsset } from "./assets.js";
import type { DeploymentOptions } from "./deployment.js";

/** The text a packaged fetch of `logicalSource` serves, read at generation. */
function packagedBodyText(
    options: DeploymentOptions & { readonly fileName: string },
    logicalSource: string,
): string {
    const asset = resolveBundledAsset(logicalSource, options.fileName, options);
    return readAssetTextSync(asset, options.fileName);
}

/** Resolve and register the same file the packaged fetch will read at runtime. */
export function packagedFetchText(
    context: Parameters<typeof packagedFetchCandidate>[0],
    url: string,
): string | undefined {
    const candidate = packagedFetchCandidate(context, url);
    return candidate.output
        ? packagedBodyText(context.options, candidate.logicalSource)
        : undefined;
}

/** A document's JSON text parsed at generation; `fail` refuses text that is not JSON. */
export function parsedDocument(
    text: string,
    fail: (message: string) => never,
): unknown {
    try {
        return JSON.parse(text);
    } catch (error: unknown) {
        return fail(
            `Packaged graph document is not JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

/**
 * A direct member write of a parsed document (`graph.name = value`), made
 * at generation; false where generation cannot follow it (a value other
 * than a record, a prototype write).
 */
export function writeDocumentMember(
    document: unknown,
    name: string,
    value: unknown,
): boolean {
    if (!isRecord(document) || name === "__proto__") return false;
    Object.defineProperty(document, name, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
    return true;
}
