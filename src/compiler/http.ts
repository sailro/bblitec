import ts from "typescript";
import type { DataLowerer } from "./data-lowering.js";
import { type Value } from "./types.js";
import { packagedBodyRead } from "./static-fetch.js";
import { ApplicationRealmRequired } from "./worker-modules.js";

/**
 * The request cache modes native fetches honour. Native transport and
 * packaged responses keep no HTTP cache, so each of these reads the network
 * or the package, as with an empty browser cache; `only-if-cached` would
 * fail there and refuses.
 */
export const CACHE_MODES: ReadonlySet<string> = new Set([
    "default",
    "no-store",
    "reload",
    "no-cache",
    "force-cache",
]);

/**
 * `init.signal`, `init.headers` and `init.credentials` of a RequestInit held
 * at run time: the seam's fields, a signal never set being absent.
 */
export function requestInitProperty(
    lowerer: DataLowerer,
    owner: Value,
    property: string,
): Value | undefined {
    if (owner.dataType?.kind !== "request-init") return undefined;
    if (property === "signal")
        return lowerer.leafValue(
            `bbl::web_platform::request_signal(${owner.cpp})`,
            { kind: "optional", inner: { kind: "abort-signal" } },
        );
    if (property === "headers")
        return lowerer.leafValue(`(${owner.cpp}).headers`, {
            kind: "optional",
            inner: { kind: "http-headers" },
        });
    if (property === "credentials")
        return lowerer.leafValue(`(${owner.cpp}).credentials`, {
            kind: "optional",
            inner: { kind: "string" },
        });
    return undefined;
}

export function httpResponseProperty(
    lowerer: DataLowerer,
    owner: Value,
    property: string,
): Value | undefined {
    if (owner.dataType?.kind !== "http-response") return undefined;
    if (property === "ok")
        return lowerer.leafValue(`bbl::pal::http_response_ok(${owner.cpp})`, {
            kind: "boolean",
        });
    if (property === "status")
        return lowerer.leafValue(`(${owner.cpp})->status`, { kind: "number" });
    if (property === "url")
        return lowerer.leafValue(`(${owner.cpp})->url`, { kind: "string" });
    if (property === "statusText")
        return lowerer.leafValue(`(${owner.cpp})->status_text`, {
            kind: "string",
        });
    if (property === "bodyUsed")
        return lowerer.leafValue(
            `bbl::pal::http_response_body_used(${owner.cpp})`,
            { kind: "boolean" },
        );
    if (property === "headers")
        return lowerer.leafValue(`(${owner.cpp})->headers`, {
            kind: "http-headers",
        });
    if (property === "body")
        return lowerer.leafValue(`bbl::pal::http_response_body(${owner.cpp})`, {
            kind: "optional",
            inner: { kind: "byte-stream" },
        });
    return undefined;
}

export function compileHttpResponseMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value | undefined {
    if (owner.dataType?.kind !== "http-response") return undefined;
    // A Response can also arrive through owned parameters or a deferred
    // constructor, without a fetch call having activated the promise realm.
    if (!lowerer.context.options.workers) throw new ApplicationRealmRequired();
    lowerer.context.expectArgumentCount(call, 0, 0);
    // A packaged response's read settles to a value that knows its file.
    const packagedRead = (
        result: Value,
        settled: (value: Value, source: string) => Value,
    ): Value =>
        owner.packagedBodySource &&
        result.kind === "promise" &&
        result.promiseResult
            ? {
                  ...result,
                  promiseResult: settled(
                      result.promiseResult,
                      owner.packagedBodySource,
                  ),
              }
            : result;
    if (method === "text") {
        return packagedRead(
            lowerer.leafValue(`bbl::pal::http_response_text(${owner.cpp})`, {
                kind: "promise",
                result: { kind: "string" },
            }),
            (value, packagedBodySource) => ({ ...value, packagedBodySource }),
        );
    }
    if (method === "arrayBuffer") {
        // A packaged response's fresh read is its file's bytes.
        return packagedRead(
            lowerer.leafValue(`bbl::pal::http_response_buffer(${owner.cpp})`, {
                kind: "promise",
                result: { kind: "arraybuffer" },
            }),
            (value, source) =>
                value.kind === "data"
                    ? {
                          ...value,
                          fetchedBytes: packagedBodyRead(
                              lowerer.context,
                              call,
                              source,
                          ),
                      }
                    : value,
        );
    }
    if (method === "json") {
        lowerer.context.reachFeature("data:json", call);
        return lowerer.leafValue(
            `bbl::pal::http_response_text(${owner.cpp}).then([](const std::string& text) { return bbl::js::json_parse(text); })`,
            { kind: "promise", result: { kind: "json" } },
        );
    }
    return lowerer.context.fail(
        call,
        `Runtime Response.${method} is not lowered.`,
    );
}
