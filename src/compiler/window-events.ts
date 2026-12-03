import ts from "typescript";
import { errorValue } from "./error-values.js";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";
import type { DataLowerer } from "./data-lowering.js";
import { RuntimeSearchParamsRequired } from "./search-params.js";
import { deploymentUrl, type DeploymentOptions } from "./deployment.js";
import { stringLiteral } from "../cpp-literals.js";
import { libraryStaticMember, isLibraryStatic } from "./symbols.js";
import { WINDOW_DOCUMENT_ENGINE_CPP } from "./ui-operations.js";

type WindowContext = Pick<
    LoweringServices,
    | "options"
    | "unwrap"
    | "libraryGlobal"
    | "reachFeature"
    | "cppString"
    | "fail"
    | "referenceSearch"
>;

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
 * `location.search = query` and `location.href = url`: navigation to this
 * document with another query; `href` naming another document throws at
 * run time (`window_location_assign`).
 */
export function emitWindowLocationAssignment(
    lowerer: DataLowerer,
    expression: ts.BinaryExpression,
): boolean {
    const context = lowerer.context;
    const left = context.unwrap(expression.left);
    const member = ts.isPropertyAccessExpression(left)
        ? left.name.text
        : undefined;
    if (
        !ts.isPropertyAccessExpression(left) ||
        (member !== "search" && member !== "href") ||
        context.libraryGlobal(left.expression) !== "location"
    )
        return false;
    if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken)
        context.fail(
            expression,
            `Location ${member} supports direct assignment only.`,
        );
    requireWindowHost(context, expression);
    if (!context.options.runtimeLocationSearch)
        throw new RuntimeSearchParamsRequired(true);
    const value = lowerer.compileForSink(expression.right, { kind: "string" });
    context.emit({
        kind: "expression",
        code: `${windowLocationStoreCpp(
            member,
            value,
            runtimeLocationHrefCpp(context.options),
        )};`,
    });
    return true;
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

/** Retained host method aliases use the same operation as a direct call. */
export function compileWindowServiceCall(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    hostFunction?: Value["hostFunction"],
): Value | undefined {
    const context = lowerer.context;
    const callee = libraryStaticMember(
        context.checker,
        context.unwrap(call.expression),
    );
    if (callee?.owner === "location" && callee.name === "assign") {
        if (!context.options.workers)
            context.fail(
                call,
                "Location assign requires an asynchronous application realm.",
            );
        requireWindowHost(context, call);
        context.expectArgumentCount(call, 1, 1);
        if (!context.options.runtimeLocationSearch)
            throw new RuntimeSearchParamsRequired(true);
        const target = lowerer.compileForSink(call.arguments[0]!, {
            kind: "string",
        });
        return {
            kind: "void",
            cpp: windowLocationStoreCpp(
                "href",
                target,
                runtimeLocationHrefCpp(context.options),
            ),
        };
    }
    if (callee?.owner === "location" && callee.name === "reload") {
        if (!context.options.workers)
            context.fail(
                call,
                "Location reload requires an asynchronous application realm.",
            );
        requireWindowHost(context, call);
        context.expectArgumentCount(call, 0, 0);
        return { kind: "void", cpp: "bbl::pal::window_location_reload()" };
    }
    if (hostFunction !== "clipboard-write") return undefined;
    if (!context.options.workers)
        context.fail(
            call,
            "Clipboard promises require an asynchronous application realm.",
        );
    requireWindowHost(context, call);
    context.expectArgumentCount(call, 1, 1);
    return lowerer.leafValue(
        `bbl::pal::window_clipboard_write(${lowerer.compileForSink(call.arguments[0]!, { kind: "string" })})`,
        { kind: "promise" },
    );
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

/**
 * The engine a nullable resource binding records: DOM handles belong to the
 * Window document in an application realm (a worker has none), pointer drags,
 * render tasks and synchronous scenes' handles to the default engine (one per
 * entry point). Reaches nothing.
 */
export function nullableResourceEngine(
    kind: string,
    workers: { readonly namespace: string | undefined } | undefined,
    defaultEngineCpp: string | undefined,
): { engineCpp: string } | Record<string, never> {
    const engineCpp =
        kind === "ui-element" && workers
            ? workers.namespace
                ? undefined
                : WINDOW_DOCUMENT_ENGINE_CPP
            : kind === "ui-element" ||
                kind === "pointer-drag" ||
                kind === "task"
              ? defaultEngineCpp
              : undefined;
    return engineCpp ? { engineCpp } : {};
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

/**
 * The engine the Window's input state (its gamepads) is read through: the
 * entry's, or, before any exists (an input source built ahead of
 * `createEngine`), an application realm's Window engine, as its listeners
 * use.
 */
export function windowInputEngine(
    context: Parameters<typeof documentEngine>[0],
    node: ts.Node,
): string {
    return (
        (context.defaultEngine() === undefined
            ? documentEngine(context, node)
            : undefined) ?? context.requireDefaultEngine(node)
    );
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

export function compileWindowIdentity(
    context: WindowContext,
    expression: ts.Expression,
): Value | undefined {
    if (
        context.options.runtimeLocationSearch &&
        ts.isPropertyAccessExpression(expression) &&
        (expression.name.text === "search" ||
            expression.name.text === "href") &&
        context.libraryGlobal(expression.expression) === "location"
    ) {
        requireWindowHost(context, expression);
        return {
            kind: "string",
            cpp:
                expression.name.text === "search"
                    ? runtimeLocationSearchCpp(context.options)
                    : runtimeLocationHrefCpp(context.options),
            dataType: { kind: "string" },
        };
    }
    if (!context.options.workers || context.options.workers.namespace)
        return undefined;
    const global = context.libraryGlobal(expression);
    if (global === "document") {
        requireWindowHost(context, expression);
        const cpp = "bbl::pal::window_document_identity()";
        return {
            kind: "record",
            cpp,
            objectIdentityCpp: cpp,
            truthinessCpp: "true",
            recordProperties: {},
            domEventTargetCpp: "bbl::DomEventTarget::document()",
        };
    }
    if (global === "screen") {
        requireWindowHost(context, expression);
        const recordProperties: Record<string, Value> = {};
        for (const [name, field] of Object.entries({
            width: "width",
            height: "height",
            availWidth: "available_width",
            availHeight: "available_height",
            colorDepth: "color_depth",
            pixelDepth: "color_depth",
        })) {
            recordProperties[name] = {
                kind: "number",
                cpp: `bbl::pal::window_screen_metrics().${field}`,
                readOnly: true,
            };
        }
        return {
            kind: "record",
            cpp: "",
            objectIdentityCpp: "bbl::pal::window_screen_identity()",
            truthinessCpp: "true",
            recordProperties,
        };
    }
    if (!["window", "globalThis"].includes(global ?? "")) return undefined;
    requireWindowHost(context, expression);
    return windowIdentity();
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
