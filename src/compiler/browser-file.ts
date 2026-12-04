import { EmissionSet } from "./emission-transaction.js";
import { fileTypes } from "../file-types.js";
import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";

import { type Value } from "./types.js";
import { namedMember } from "./symbols.js";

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
    | "bindings"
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
    | "dataLowerer"
    | "fail"
> {}

function isFileValue(
    value: Value,
    kind: "file" | "blob" | "file-list",
): boolean {
    return value.kind === kind || value.dataType?.kind === kind;
}

type DefaultGlobalContext = Pick<
    BrowserFileContext,
    "libraryGlobal" | "bindings" | "unwrap"
>;

function isDefaultGlobal(
    context: DefaultGlobalContext,
    expression: ts.Expression,
    name: string,
): expression is ts.Identifier {
    return (
        context.libraryGlobal(expression) === name &&
        ts.isIdentifier(expression)
    );
}

/**
 * The object-URL static of the default `URL` a callee names:
 * `createObjectURL` or `revokeObjectURL`, else undefined.
 */
export function objectUrlMethod(
    context: DefaultGlobalContext & Pick<BrowserFileContext, "checker">,
    callee: ts.Expression,
): "createObjectURL" | "revokeObjectURL" | undefined {
    const member = namedMember(context.checker, context.unwrap(callee));
    return member &&
        isDefaultGlobal(context, member.expression, "URL") &&
        (member.name === "createObjectURL" || member.name === "revokeObjectURL")
        ? member.name
        : undefined;
}

export function browserFileElementRead(
    context: Pick<
        BrowserFileContext,
        "compileValue" | "fail" | "reachFeature" | "bindings"
    >,
    owner: Value,
    expression: ts.ElementAccessExpression,
    preparedIndex?: Value,
): Value {
    const retained = context.bindings.retainedValue(owner, "file_list_owner");
    const index =
        preparedIndex ?? context.compileValue(expression.argumentExpression);
    if (index.kind !== "number" || index.staticNumber !== 0) {
        context.fail(
            expression.argumentExpression,
            "Native FileList supports only the first file at index 0.",
        );
    }
    context.reachFeature("browser:file", expression);
    return {
        kind: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "file" },
            undefinedOnly: true,
        },
        cpp: `bbl::js::optional_file(bbl::js::file_at(${retained.cpp}, 0u))`,
        impure: true,
    };
}

/** Property reads on Blob/FileList/FileReader values. */
export function compileBrowserFileProperty(
    context: BrowserFileContext,
    owner: Value,
    expression: ts.PropertyAccessExpression,
): Value | undefined {
    const property = expression.name.text;
    if (owner.kind === "file-reader") {
        // Only readAsText is lowered, so a result is text or null.
        if (property !== "result")
            context.fail(
                expression.name,
                `FileReader property '${property}' is not lowered; result is supported.`,
            );
        return {
            kind: "data",
            cpp: `${owner.cpp}.result()`,
            dataType: { kind: "optional", inner: { kind: "string" } },
            readOnly: true,
        };
    }
    if (owner.kind === "ui-element" && property === "files") {
        if (owner.uiTag !== "input") {
            context.fail(
                expression,
                'The native files list exists only on a retained <input type="file">.',
            );
        }
        if (!owner.uiFileInput) {
            context.fail(
                expression,
                "Reading input.files requires a preceding static assignment input.type = 'file'.",
            );
        }
        const engine = context.requireEngine(owner, expression);
        context.reachFeature("browser:file", expression);
        return {
            kind: "data",
            dataType: { kind: "file-list" },
            cpp: `bbl::js::input_files(${engine}, ${owner.cpp})`,
            engineCpp: engine,
            truthinessCpp: "true",
        };
    }
    return browserFileDataProperty(context, owner, expression);
}

export function browserFileDataProperty(
    context: Pick<BrowserFileContext, "fail" | "reachFeature">,
    owner: Value,
    expression: ts.PropertyAccessExpression,
): Value | undefined {
    const property = expression.name.text;
    if (isFileValue(owner, "file")) {
        if (property !== "name" && property !== "size")
            context.fail(
                expression.name,
                `Native File exposes name and size, not '${property}'.`,
            );
        context.reachFeature("browser:file", expression);
        return {
            kind: property === "name" ? "string" : "number",
            cpp: `bbl::js::file_${property}(${owner.cpp})`,
            dataType: { kind: property === "name" ? "string" : "number" },
        };
    }
    if (isFileValue(owner, "blob")) {
        if (property === "type") {
            return {
                kind: "data",
                cpp: `${owner.cpp}.type()`,
                dataType: { kind: "string" },
                readOnly: true,
            };
        }
        if (property === "size") {
            return {
                kind: "number",
                cpp: `static_cast<double>(${owner.cpp}.size())`,
                dataType: { kind: "number" },
            };
        }
        context.fail(
            expression.name,
            `Blob property '${property}' is not lowered; supported properties are type and size.`,
        );
    }
    if (isFileValue(owner, "file-list")) {
        if (property === "length") {
            return {
                kind: "number",
                cpp: `static_cast<double>(${owner.cpp}.length())`,
                dataType: { kind: "number" },
            };
        }
        context.fail(
            expression.name,
            `FileList property '${property}' is not lowered; use length or index 0.`,
        );
    }
    return undefined;
}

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

/**
 * Browser-erasure carve-out. It is deliberately structural and default-global
 * based, so the compile-time object URLs inside executed texture producers are
 * still owned by that producer's Chromium path.
 */
export function isNativeBrowserFileExpression(
    context: Pick<
        BrowserFileContext,
        "libraryGlobal" | "bindings" | "unwrap" | "checker"
    >,
    expression: ts.Expression,
): boolean {
    const value = context.unwrap(expression);
    if (
        ts.isNewExpression(value) &&
        (isDefaultGlobal(context, value.expression, "Blob") ||
            isDefaultGlobal(context, value.expression, "FileReader"))
    ) {
        return true;
    }
    if (
        ts.isCallExpression(value) &&
        objectUrlMethod(context, value.expression) !== undefined
    ) {
        return true;
    }
    let filesOwner: ts.Expression | undefined;
    if (ts.isElementAccessExpression(value)) {
        const list = context.unwrap(value.expression);
        if (ts.isPropertyAccessExpression(list) && list.name.text === "files") {
            filesOwner = context.unwrap(list.expression);
        }
    } else if (
        ts.isPropertyAccessExpression(value) &&
        value.name.text === "files"
    ) {
        filesOwner = context.unwrap(value.expression);
    }
    if (
        filesOwner &&
        ts.isIdentifier(filesOwner) &&
        context.bindings.lookupOptional(filesOwner)?.kind === "ui-element"
    ) {
        return true;
    }
    return false;
}
