import { EmissionSet } from "./emission-transaction.js";
import { fileTypes } from "../file-types.js";
import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";

/**
 * The bounded browser file surface is a host service, like Web Storage.  This
 * module owns its value shapes so Blob/object-URL/File handling does not become
 * another branch in the Babylon intrinsic registry.
 */
export interface BrowserFileContext extends Pick<
    LoweringServices,
    | "objectProperty"
    | "checker"
    | "dynamicBindings"
    | "options"
    | "defaultEngine"
    | "unwrap"
    | "resolveStaticExpression"
    | "libraryGlobal"
    | "propertyName"
    | "compileValue"
    | "compileStringLiteral"
    | "compileNumber"
    | "cppString"
    | "expectArgumentCount"
    | "expectKind"
    | "expectSameEngine"
    | "requireEngine"
    | "requireDefaultEngine"
    | "reachFeature"
    | "reachJsData"
    | "reachFileReader"
    | "fail"
> {}

/**
 * Validate and canonicalize the static `<input accept>` list. Exact MIME
 * tokens, `type/*` wildcards and safe extensions are supported; other
 * wildcards, parameters, empty entries, and every unmappable MIME token
 * refuse by name.
 */
export function validateFileAccept(
    context: Pick<BrowserFileContext, "fail">,
    value: string,
    node: ts.Node,
): string {
    if (value.length === 0) return "";
    const tokens = value.split(",").map((token) => token.trim());
    const canonical: string[] = [];
    const extensions = new EmissionSet<string>();
    for (const token of tokens) {
        if (token.length === 0) {
            context.fail(node, "File input accept contains an empty entry.");
        }
        if (/^\.[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(token)) {
            const extension = token.toLowerCase();
            extensions.add(extension.slice(1));
            canonical.push(extension);
            continue;
        }
        if (
            !/^[A-Za-z0-9!#$&^_.+-]+\/([A-Za-z0-9!#$&^_.+-]+|\*)$/.test(token)
        ) {
            context.fail(
                node,
                `File input accept entry '${token}' is not supported; use an exact MIME type, a type/* wildcard or a safe extension such as '.json'.`,
            );
        }
        const mime = token.toLowerCase();
        // `image/*` names every file type under its top-level type.
        const inferred = fileTypes.filter((type) =>
            mime.endsWith("/*")
                ? type.mime.startsWith(mime.slice(0, -1))
                : type.mime === mime,
        );
        if (inferred.length === 0) {
            context.fail(
                node,
                `File input accept entry '${token}' cannot be mapped to a safe extension.`,
            );
        }
        for (const type of inferred) extensions.add(type.extension);
        canonical.push(mime);
    }
    if (extensions.size === 0) {
        context.fail(
            node,
            "File input accept must contain a safe extension or a supported MIME type.",
        );
    }
    return [...new EmissionSet(canonical)].join(",");
}
