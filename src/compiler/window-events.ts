import ts from "typescript";
import { errorValue } from "./error-values.js";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";
import { RuntimeSearchParamsRequired } from "./search-params.js";
import { deploymentUrl, type DeploymentOptions } from "./deployment.js";
import { stringLiteral } from "../cpp-literals.js";
import { isLibraryStatic } from "./symbols.js";
import { WINDOW_DOCUMENT_ENGINE_CPP } from "./ui-operations.js";

/** What the run-time location reads: the deployment and the page's first search. */
type RuntimeLocationOptions = Pick<
    LoweringServices["options"],
    "initialSearch" | "search"
> &
    DeploymentOptions;

/** The live query, read at run time from the realm host's location. */
export function runtimeLocationSearchCpp(
    options: RuntimeLocationOptions,
): string {
    return `bbl::pal::window_location_search(${stringLiteral(options.initialSearch ?? options.search)})`;
}

/** The document's href at run time: the deployment URL with the live query. */
export function runtimeLocationHrefCpp(
    options: RuntimeLocationOptions,
): string {
    return `(std::string(${stringLiteral(deploymentUrl(options).href)}) + ${runtimeLocationSearchCpp(options)})`;
}

/** The engine's link navigation: an activated link assigns the location (`window_location_assign`). */
export function linkNavigationInstallCpp(
    engine: string,
    options: RuntimeLocationOptions,
): string {
    return `bbl::ui_set_link_navigation(${engine}, [](const std::string& url) { bbl::pal::window_location_assign(url, ${runtimeLocationHrefCpp(options)}); })`;
}

/**
 * The document's URL, which relative links resolve against: the live href
 * where the program navigates its query, else the deployment's.
 */
export function documentUrlCpp(
    options: RuntimeLocationOptions &
        Pick<LoweringServices["options"], "runtimeLocationSearch">,
): string {
    return options.runtimeLocationSearch
        ? runtimeLocationHrefCpp(options)
        : stringLiteral(deploymentUrl(options).href + options.search);
}

/**
 * `location.search = query` or `location.href = url` (`member`) of
 * `value`, the document's live href `href`, as both pipelines spell it;
 * `location.assign(url)` is the href's.
 */
export function windowLocationStoreCpp(
    member: "search" | "href",
    value: string,
    href: string,
): string {
    return member === "search"
        ? `bbl::pal::window_location_set_search(${value})`
        : `bbl::pal::window_location_assign(${value}, ${href})`;
}

/**
 * A link's activation, clicked or `click()`: `location.assign(href)` in this
 * realm, installed as the engine's link navigation; a link opening another
 * browsing context stays inert natively.
 */
export function linkNavigationCpp(
    context: Pick<
        LoweringServices,
        "options" | "reachFeature" | "fail" | "cppString"
    >,
    engine: string,
    site: ts.Node,
): string {
    requireWindowHost(context, site);
    if (!context.options.runtimeLocationSearch)
        throw new RuntimeSearchParamsRequired(true);
    return linkNavigationInstallCpp(engine, context.options);
}

export function requireWindowHost(
    context: Pick<LoweringServices, "options" | "reachFeature" | "fail">,
    node: ts.Node,
): void {
    if (context.options.workers?.namespace)
        context.fail(node, "This Window API requires an application realm.");
    context.reachFeature("platform:window", node);
    context.reachFeature("ui:rml", node);
}

/** DOM handles belong to the Window document in application realms, even when
 * that realm also owns a rendering engine. Synchronous scenes use their engine. */
export function documentEngine(
    context: Pick<
        LoweringServices,
        | "options"
        | "defaultEngine"
        | "requireDefaultEngine"
        | "reachFeature"
        | "fail"
    >,
    node: ts.Node,
): string | undefined {
    if (!context.options.workers)
        return context.defaultEngine() === undefined
            ? undefined
            : context.requireDefaultEngine(node);
    requireWindowHost(context, node);
    return WINDOW_DOCUMENT_ENGINE_CPP;
}

function windowIdentity(): Value {
    const cpp = `std::addressof(${WINDOW_DOCUMENT_ENGINE_CPP})`;
    return {
        kind: "record",
        cpp,
        objectIdentityCpp: cpp,
        truthinessCpp: "true",
        recordProperties: {},
        domEventTargetCpp: "bbl::DomEventTarget::window()",
    };
}

/**
 * An error or rejection event the Window dispatches (`ApplicationErrorEvent`):
 * its target is the Window; its current target is the Window only while the
 * dispatch runs.
 */
export function windowErrorEventValue(
    context: Pick<LoweringServices, "cppString">,
    cpp: string,
    rejection: boolean,
): Value {
    const message: Value = { kind: "string", cpp: `${cpp}.message` };
    const error = errorValue(message, "Error", (text) =>
        context.cppString(text),
    );
    return {
        kind: "record",
        cpp,
        nativeErrorEvent: true,
        truthinessCpp: "true",
        recordProperties: {
            type: {
                kind: "string",
                cpp: context.cppString(
                    rejection ? "unhandledrejection" : "error",
                ),
                staticString: rejection ? "unhandledrejection" : "error",
            },
            target: windowIdentity(),
            currentTarget: {
                kind: "data",
                cpp: `bbl::dom_target_value(bbl::dom_event_owner(${cpp}), bbl::dom_event_state(${cpp}).current_target)`,
                dataType: { kind: "optional", inner: { kind: "event-target" } },
            },
            cancelable: { kind: "boolean", cpp: "true", staticBoolean: true },
            defaultPrevented: {
                kind: "boolean",
                cpp: `${cpp}.is_default_prevented()`,
            },
            ...(rejection
                ? { reason: error }
                : {
                      error,
                      message,
                      filename: {
                          kind: "string" as const,
                          cpp: context.cppString(""),
                          staticString: "",
                      },
                      lineno: {
                          kind: "number" as const,
                          cpp: "0.0",
                          staticNumber: 0,
                      },
                      colno: {
                          kind: "number" as const,
                          cpp: "0.0",
                          staticNumber: 0,
                      },
                  }),
        },
    };
}

/** `document.hidden` or `document.visibilityState`. */
export function isDocumentVisibilityRead(
    context: Pick<LoweringServices, "unwrap" | "libraryGlobal">,
    expression: ts.Expression,
): expression is ts.PropertyAccessExpression {
    const read = context.unwrap(expression);
    return (
        ts.isPropertyAccessExpression(read) &&
        (read.name.text === "hidden" || read.name.text === "visibilityState") &&
        context.libraryGlobal(read.expression) === "document"
    );
}

/**
 * `document.hidden` (a bool) or `document.visibilityState` (a string) over
 * the document's hidden state `hiddenCpp`. Both pipelines read it.
 */
export function documentVisibilityCpp(
    hiddenCpp: string,
    property: "hidden" | "visibilityState",
): string {
    return property === "hidden"
        ? hiddenCpp
        : `std::string(${hiddenCpp} ? "hidden" : "visible")`;
}

/** `document.hasFocus()`. */
export function isDocumentFocusCall(
    context: Pick<LoweringServices, "unwrap" | "checker">,
    expression: ts.Expression,
): expression is ts.CallExpression {
    const call = context.unwrap(expression);
    return (
        ts.isCallExpression(call) &&
        call.arguments.length === 0 &&
        isLibraryStatic(
            context.checker,
            call.expression,
            "document",
            "hasFocus",
        )
    );
}

/**
 * Whether a document answers visibility and focus here: a visibility
 * callback's argument, a Window application's document or a created
 * engine's.
 */
export function documentVisibilityAvailable(
    context: Pick<
        LoweringServices,
        "options" | "defaultEngine" | "platformDocumentHidden"
    >,
): boolean {
    return (
        context.platformDocumentHidden() !== undefined ||
        (context.options.workers
            ? !context.options.workers.namespace
            : context.defaultEngine() !== undefined)
    );
}

/**
 * A visibility read's `document_hidden` C++: the callback's argument inside
 * a visibility callback, the owning document's state elsewhere.
 */
export function documentHiddenCpp(
    context: Pick<
        LoweringServices,
        | "options"
        | "defaultEngine"
        | "requireDefaultEngine"
        | "reachFeature"
        | "fail"
        | "platformDocumentHidden"
    >,
    read: ts.PropertyAccessExpression,
): string | undefined {
    const callback = context.platformDocumentHidden();
    if (callback !== undefined) return callback;
    const engine = documentEngine(context, read);
    return engine === undefined ? undefined : `${engine}.document_hidden`;
}

/** The element a `getComputedStyle(element)` or `window.getComputedStyle(element)` call reads. */
export function computedStyleElement(
    context: Pick<LoweringServices, "unwrap" | "libraryGlobal" | "checker">,
    expression: ts.Expression,
): ts.Expression | undefined {
    const call = context.unwrap(expression);
    if (!ts.isCallExpression(call) || call.arguments.length === 0)
        return undefined;
    const callee = context.unwrap(call.expression);
    const global =
        context.libraryGlobal(callee) === "getComputedStyle" ||
        isLibraryStatic(context.checker, callee, "window", "getComputedStyle");
    return global ? call.arguments[0] : undefined;
}
