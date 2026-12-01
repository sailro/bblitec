import ts from "typescript";
import { cppIdentifierPattern } from "../cpp-literals.js";
import { absenceOf, isAbsentValue } from "./values/model.js";
import type { DataLowerer } from "./data-lowering.js";
import type { LoweringServices } from "./lowering-services.js";
import { optionalPresentCpp, optionalValueCpp, type Value } from "./types.js";
import { packagedBodyRead } from "./static-fetch.js";
import { ApplicationRealmRequired } from "./worker-modules.js";

type HttpContext = Pick<LoweringServices, "unwrap" | "libraryGlobal">;

export function compileHttpFunction(
    context: HttpContext,
    expression: ts.Expression,
): Value | undefined {
    return context.libraryGlobal(expression) === "fetch"
        ? { kind: "callback", cpp: "", hostFunction: "fetch" }
        : undefined;
}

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

function expectCacheMode(
    context: Pick<LoweringServices, "fail">,
    mode: string | undefined,
    site: ts.Node,
): void {
    if (mode === undefined || !CACHE_MODES.has(mode))
        context.fail(
            site,
            `fetch option 'cache' must be a static ${[...CACHE_MODES].join("/")} mode.`,
        );
}

/**
 * Whether request options carry only a cache mode, which a packaged
 * response answers as a one-argument fetch does. The mode is validated.
 */
export function cacheOnlyRequestOptions(
    context: Pick<
        LoweringServices,
        "unwrap" | "propertyName" | "compileValue" | "fail"
    >,
    options: ts.Expression | undefined,
): boolean {
    const object = options && context.unwrap(options);
    if (!object || !ts.isObjectLiteralExpression(object)) return false;
    const assignments = object.properties.filter(ts.isPropertyAssignment);
    if (
        assignments.length === 0 ||
        assignments.length !== object.properties.length ||
        !assignments.every(
            (property) => context.propertyName(property.name) === "cache",
        )
    )
        return false;
    for (const property of assignments)
        expectCacheMode(
            context,
            context.compileValue(property.initializer).staticString,
            property.initializer,
        );
    return true;
}

/** Calls with request options or a retained fetch function use runtime transport. */
export function compileHttpCall(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    hostFunction?: Value["hostFunction"],
): Value | undefined {
    const context = lowerer.context;
    const callee = context.unwrap(call.expression);
    const global = context.libraryGlobal(callee) === "fetch";
    if (!global && hostFunction !== "fetch") return undefined;
    if (
        global &&
        (call.arguments.length === 1 ||
            (call.arguments.length === 2 &&
                context.probeEmission(
                    () => cacheOnlyRequestOptions(context, call.arguments[1]),
                    () => false,
                )))
    )
        return undefined;
    // Runtime transport settles on the application realm's task queue.
    context.reachFeature("platform:http", call);
    context.expectArgumentCount(call, 1, 2);
    context.reachJsData();
    const snapshot = (value: Value, site: ts.Node, name: string): string => {
        const cpp = context.allocateTemporaryCppName(name);
        context.emit({
            kind: "declaration",
            type: "std::string",
            name: cpp,
            initializer: lowerer.compileKnownValueForSink(
                value,
                { kind: "string" },
                site,
            ),
        });
        return `std::move(${cpp})`;
    };
    const url = snapshot(
        context.compileValue(call.arguments[0]!),
        call.arguments[0]!,
        "http_url",
    );
    const optionsNode = call.arguments[1];
    const options = optionsNode ? context.compileValue(optionsNode) : undefined;
    // A RequestInit held at run time (a parameter of a fetch the program
    // wraps): the web platform seam's own request, its signal and headers.
    const runtimeInit = options?.dataType;
    if (
        runtimeInit?.kind === "request-init" ||
        (runtimeInit?.kind === "optional" &&
            runtimeInit.inner.kind === "request-init")
    ) {
        context.reachFeature("platform:web-platform", call);
        // Evaluated after the URL, as the call does; a name is read in place.
        const init = cppIdentifierPattern.test(options!.cpp)
            ? options!.cpp
            : context.allocateTemporaryCppName("http_init");
        if (init !== options!.cpp)
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: init,
                initializer: options!.cpp,
            });
        return lowerer.leafValue(
            `bbl::web_platform::fetch_response(${url}, ${init})`,
            { kind: "promise", result: { kind: "http-response" } },
        );
    }
    if (
        options &&
        options.kind !== "record" &&
        !(absenceOf(options) === "undefined")
    )
        context.fail(
            optionsNode!,
            "fetch request options require a specialized record.",
        );
    const fields = options?.recordProperties ?? {};
    for (const name of Object.keys(fields))
        if (
            ![
                "method",
                "headers",
                "body",
                "cache",
                "keepalive",
                "signal",
            ].includes(name)
        )
            context.fail(
                optionsNode!,
                `fetch option '${name}' is not lowered.`,
            );
    if (fields.cache)
        expectCacheMode(context, fields.cache.staticString, optionsNode!);
    const method = fields.method
        ? snapshot(fields.method, optionsNode!, "http_method")
        : '"GET"';
    const headers = fields.headers;
    if (
        headers &&
        (headers.kind !== "record" ||
            Object.keys(headers.recordGetters ?? {}).length ||
            Object.keys(headers.recordMethods ?? {}).length)
    )
        context.fail(
            optionsNode!,
            "fetch headers require a string-valued record.",
        );
    const entries = Object.entries(headers?.recordProperties ?? {}).map(
        ([name, value]) =>
            `{${context.cppString(name)}, ${snapshot(value, optionsNode!, "http_header")}}`,
    );
    const body =
        !fields.body || fields.body.kind === "json-null"
            ? "std::nullopt"
            : snapshot(fields.body, optionsNode!, "http_body");
    const keepalive = fields.keepalive
        ? lowerer.compileKnownValueForSink(
              fields.keepalive,
              { kind: "boolean" },
              optionsNode!,
          )
        : undefined;
    const signal = fields.signal
        ? requestSignal(lowerer, fields.signal, optionsNode!)
        : undefined;
    return lowerer.leafValue(
        `bbl::pal::fetch_deployed(${url}, bbl::pal::HttpRequest{${method}, {${entries.join(", ")}}, ${body}${keepalive ? `, ${keepalive}` : ""}}${signal ? `, ${signal}` : ""})`,
        { kind: "promise", result: { kind: "http-response" } },
    );
}

/**
 * A request's `signal` option: an AbortSignal, `undefined` (none), or an
 * optional signal read at the call; its value is snapshotted in order.
 */
function requestSignal(
    lowerer: DataLowerer,
    value: Value,
    site: ts.Node,
): string | undefined {
    const context = lowerer.context;
    if (isAbsentValue(value)) {
        context.emitDiscardedValue(value);
        return undefined;
    }
    const type = value.dataType;
    const optional = type?.kind === "optional";
    if ((optional ? type.inner : type)?.kind !== "abort-signal")
        return context.fail(
            site,
            "fetch option 'signal' requires an AbortSignal, null or undefined.",
        );
    const cpp = context.allocateTemporaryCppName("http_signal");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: cpp,
        initializer: value.cpp,
    });
    return optional
        ? `(${optionalPresentCpp(cpp)} ? ${optionalValueCpp(cpp)} : bbl::js::AbortSignal{})`
        : cpp;
}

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
