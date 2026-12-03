import { hostAccessorValue } from "./host-globals.js";
import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";
import { argumentAt, propertyKey, unwrapExpression } from "./syntax.js";
import { canvasEncodeQuality, canvasEncodeType } from "./image-bitmaps.js";
import {
    declaredInDefaultLibrary,
    libraryName,
    namedMember,
    type NamedMember,
} from "./symbols.js";
import type { Value } from "./types.js";
import type { WorkerLoweringContext } from "./workers.js";
import { documentEngine, requireWindowHost } from "./window-events.js";
import { isWindowObserver, windowInterfaceTypeof } from "./dom-targets.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { nativeFunctionValue } from "./native-function-values.js";
import { resolvedBuiltinConstructor } from "./builtin-constructors.js";
import { receiverType } from "./dynamic-binding-storage.js";
import { parseMediaQuery } from "../media-query.js";
import { uiCanvasClientSizeCpp } from "./ui-operations.js";
import {
    createMutationObserverCpp,
    MUTATION_OBSERVER_REFUSALS,
    mutationDisconnectCpp,
    mutationObservation,
    mutationObserveCpp,
} from "../mutation-observer-shapes.js";

/** The globals natively a function whatever the realm (`typeof Worker`). */
export const NATIVE_FUNCTION_GLOBALS: ReadonlySet<string> = new Set(["Worker"]);

/** A canvas element's members natively a function (`typeof canvas.transferControlToOffscreen`). */
export const CANVAS_FUNCTION_MEMBERS: ReadonlySet<string> = new Set([
    "transferControlToOffscreen",
]);

export interface CanvasContext
    extends
        WorkerLoweringContext,
        Pick<
            LoweringServices,
            | "checker"
            | "compileStringLiteral"
            | "expectArgumentCount"
            | "isCanvasElement"
            | "reachFeature"
            | "callbackIdentity"
            | "defaultEngine"
            | "requireDefaultEngine"
            | "dynamicBindings"
        > {}

function hasDomInterface(
    context: CanvasContext,
    expression: ts.Expression,
    name: string,
): boolean {
    const symbol = context.checker
        .getNonNullableType(receiverType(context, expression))
        .getSymbol();
    return (
        symbol?.name === name &&
        (symbol.declarations?.some(ts.isInterfaceDeclaration) ?? false) &&
        declaredInDefaultLibrary(symbol)
    );
}

/** Pick/Omit views retain the original DOM method declarations. */
function hasDomMethod(
    context: CanvasContext,
    expression: NamedMember,
    interfaceName: string,
): boolean {
    const type = context.checker.getNonNullableType(
        receiverType(context, expression.expression),
    );
    const method = type.getProperty(expression.name);
    return (
        declaredInDefaultLibrary(method) &&
        (method?.declarations ?? []).some(
            (declaration) =>
                ts.isInterfaceDeclaration(declaration.parent) &&
                declaration.parent.name.text === interfaceName,
        )
    );
}

function canvasOwner(
    context: CanvasContext,
    expression: ts.Expression,
): Value | undefined {
    const type = context.checker.getTypeAtLocation(expression);
    if (libraryName(type) !== "OffscreenCanvas") return undefined;
    const mapped = context.dataTypes.fromTsType(type, expression);
    if (mapped?.kind !== "handle" || mapped.handle !== "offscreen-canvas")
        return undefined;
    return context.compileValue(expression);
}

/**
 * `matchMedia(query)` and its result's reads, as both pipelines spell
 * them: the Window realm's `bbl::pal::MediaQueryList` (`refusal` for a
 * literal query outside the represented grammar, `parseMediaQuery`).
 */
export const MEDIA_QUERY = {
    reads: ["matches", "media"],
    refusal: "matchMedia query is outside the represented media grammar.",
    represented: (query: string): boolean =>
        parseMediaQuery(query, "window") !== undefined,
    create: (query: string): string => `bbl::pal::create_media_query(${query})`,
    read: (owner: string, name: string): string => `(${owner})->${name}()`,
} as const;

export function readMediaQueryProperty(
    context: CanvasContext,
    owner: Value,
    access: ts.PropertyAccessExpression,
): Value | undefined {
    if (
        owner.kind !== "worker-media-query" ||
        !(MEDIA_QUERY.reads as readonly string[]).includes(access.name.text)
    )
        return undefined;
    requireWindowHost(context, access);
    return {
        kind: access.name.text === "matches" ? "boolean" : "string",
        cpp: MEDIA_QUERY.read(owner.cpp, access.name.text),
        readOnly: true,
    };
}

/**
 * A canvas size read, and which of the engine's two dimensions answers it.
 *
 * `clientWidth`/`clientHeight` are the logical window box rather than the
 * backing store, and the pin reads both: pointer mapping scales a client
 * coordinate by `backingWidth / clientWidth`. The PAL retains both sizes so
 * Windows display scaling and interactive resize keep that ratio faithful.
 */
export interface CanvasSizeProperty {
    readonly axis: "width" | "height";
    readonly client: boolean;
}

const CANVAS_SIZE_AXES: ReadonlyMap<string, CanvasSizeProperty> = new Map([
    ["width", { axis: "width", client: false }],
    ["height", { axis: "height", client: false }],
    ["clientWidth", { axis: "width", client: true }],
    ["clientHeight", { axis: "height", client: true }],
]);

/** The engine dimension a read of the surface canvas's `name` answers; undefined for another property. */
export function canvasSizeAxis(name: string): CanvasSizeProperty | undefined {
    return CANVAS_SIZE_AXES.get(name);
}

/** A read of the surface canvas's size over `engine`: its client box or its backing extent, as a double. */
export function canvasSizeCpp(
    engine: string,
    property: CanvasSizeProperty,
): string {
    return property.client
        ? `${engine}.canvas_client_${property.axis}`
        : `static_cast<double>(${engine}.options.${property.axis})`;
}

/** The window size dimension the library global `name` (`innerWidth`, `innerHeight`) reads; undefined for another. */
export function windowViewportAxis(
    name: string | undefined,
): "width" | "height" | undefined {
    return name === "innerWidth"
        ? "width"
        : name === "innerHeight"
          ? "height"
          : undefined;
}

/** The window size dimension `innerWidth` or `innerHeight` reads, bare or as a member of the global object. */
export function windowViewportDimension(
    context: Pick<LoweringServices, "libraryGlobal">,
    node: ts.Expression,
): "width" | "height" | undefined {
    // Only a read spelling one of the names can be one.
    const unwrapped = unwrapExpression(node);
    const spelled = ts.isIdentifier(unwrapped)
        ? unwrapped.text
        : ts.isPropertyAccessExpression(unwrapped)
          ? unwrapped.name.text
          : undefined;
    if (
        spelled !== undefined &&
        spelled !== "innerWidth" &&
        spelled !== "innerHeight"
    )
        return undefined;
    return windowViewportAxis(context.libraryGlobal(node));
}

/**
 * The window's size along `axis`, as both pipelines read it: the Window
 * host's viewport in an application realm (no `engine`), else the engine's
 * surface size.
 */
export function windowViewportSizeCpp(
    axis: "width" | "height",
    engine: string | undefined,
): string {
    return engine === undefined
        ? `bbl::pal::window_viewport_size().${axis}`
        : canvasSizeCpp(engine, { axis, client: false });
}

/**
 * A read of the window's size: the Window host's viewport where the program
 * runs in realms, else the default engine's surface size.
 */
export function windowViewportValue(
    context: Pick<
        LoweringServices,
        "libraryGlobal" | "options" | "reachFeature" | "fail"
    > &
        Pick<CanvasContext, "requireDefaultEngine">,
    node: ts.Expression,
): Value | undefined {
    const dimension = windowViewportDimension(context, node);
    if (!dimension) return undefined;
    if (!context.options.workers)
        return {
            kind: "number",
            cpp: windowViewportSizeCpp(
                dimension,
                context.requireDefaultEngine(node),
            ),
            dataType: { kind: "number" },
        };
    requireWindowHost(context, node);
    return {
        kind: "number",
        cpp: windowViewportSizeCpp(dimension, undefined),
        dataType: { kind: "number" },
    };
}

export function compileCanvasValue(
    context: CanvasContext,
    expression: ts.Expression,
): Value | undefined {
    const node = context.unwrap(expression);
    const global = context.libraryGlobal(node);
    if (global === "document" || global === "window") {
        const engine = documentEngine(context, node);
        if (!engine) throw new ApplicationRealmRequired();
        context.reachFeature("input:dom", node);
        return {
            kind: "data",
            dataType: { kind: "event-target" },
            cpp: `bbl::dom_target_value(${engine}, bbl::DomEventTarget::${global}())`,
        };
    }
    if (!context.options.workers) {
        if (
            ((ts.isNewExpression(node) || ts.isTypeOfExpression(node)) &&
                isWindowObserver(context.libraryGlobal(node.expression))) ||
            (ts.isCallExpression(node) &&
                context.libraryGlobal(node.expression) === "matchMedia") ||
            global === "matchMedia" ||
            isWindowObserver(global)
        )
            // The Window's: its host replays the program in the application realm.
            requireWindowHost(context, node);
        return undefined;
    }
    if (global === "ResizeObserver" || global === "MutationObserver") {
        requireWindowHost(context, node);
        return {
            kind: "record",
            cpp: "",
            recordProperties: {},
            builtinConstructor: global,
        };
    }
    if (global === "matchMedia") {
        requireWindowHost(context, node);
        return nativeFunctionValue(
            context,
            node,
            {
                kind: "function",
                parameters: [{ kind: "string" }],
                result: { kind: "handle", handle: "worker-media-query" },
                identity: true,
            },
            `return ${MEDIA_QUERY.create("argument_0")};`,
        );
    }
    const accessor = hostAccessorValue(context, node);
    if (accessor) {
        requireWindowHost(context, node);
        return accessor;
    }
    if (
        ts.isPropertyAccessExpression(node) &&
        ["matches", "media"].includes(node.name.text) &&
        hasDomInterface(context, node.expression, "MediaQueryList")
    ) {
        requireWindowHost(context, node);
        const owner = context.compileValue(node.expression);
        const read = (present: Value): Value | undefined =>
            readMediaQueryProperty(context, present, node);
        return node.questionDotToken
            ? (context.dataLowerer.optionalAccess(owner, node, read) ??
                  read(owner))
            : read(context.dataLowerer.narrowOptional(owner, node.expression));
    }
    if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === "isSecureContext" &&
        ["globalThis", "window"].includes(
            context.libraryGlobal(node.expression) ?? "",
        )
    ) {
        requireWindowHost(context, node);
        return { kind: "boolean", cpp: "true", staticBoolean: true };
    }
    if (ts.isTypeOfExpression(node)) {
        const member = namedMember(
            context.checker,
            context.unwrap(node.expression),
        );
        if (
            member &&
            CANVAS_FUNCTION_MEMBERS.has(member.name) &&
            context.isCanvasElement(member.expression)
        ) {
            return {
                kind: "string",
                cpp: 'std::string("function")',
                staticString: "function",
            };
        }
    }
    const windowInterface = ts.isTypeOfExpression(node)
        ? windowInterfaceTypeof(
              context.libraryGlobal(node.expression),
              context.options.workers,
          )
        : undefined;
    if (windowInterface)
        return {
            kind: "string",
            cpp: `std::string(${JSON.stringify(windowInterface)})`,
            staticString: windowInterface,
        };
    if (
        ts.isTypeOfExpression(node) &&
        NATIVE_FUNCTION_GLOBALS.has(
            context.libraryGlobal(node.expression) ?? "",
        )
    ) {
        return {
            kind: "string",
            cpp: 'std::string("function")',
            staticString: "function",
        };
    }
    if (
        ts.isNewExpression(node) &&
        context.libraryGlobal(node.expression) === "OffscreenCanvas"
    ) {
        if (node.arguments?.length !== 2)
            return context.fail(
                node,
                "OffscreenCanvas requires width and height.",
            );
        const argumentsCpp = node.arguments.map(
            (argument) =>
                context.bindings.pinValueToTemporary(
                    {
                        kind: "number",
                        cpp: context.compileNumber(argument, "double"),
                    },
                    "canvas_dimension",
                ).cpp,
        );
        return {
            kind: "offscreen-canvas",
            dataType: { kind: "handle", handle: "offscreen-canvas" },
            cpp: `bbl::pal::create_offscreen_canvas(${argumentsCpp.join(", ")}, bbl::pal::WorkerRealm::current().host_services())`,
            impure: true,
        };
    }
    if (!context.options.workers.namespace && ts.isNewExpression(node)) {
        const constructor = resolvedBuiltinConstructor(
            context,
            node.expression,
        );
        if (
            constructor === "MutationObserver" ||
            constructor === "ResizeObserver"
        ) {
            if (node.arguments?.length !== 1)
                return context.fail(
                    node,
                    constructor === "MutationObserver"
                        ? MUTATION_OBSERVER_REFUSALS.callback
                        : `${constructor} requires one callback.`,
                );
            requireWindowHost(context, node);
            const callback = context.callbacks.compileFrameCallback(
                argumentAt(node, 0),
                "void",
            );
            return constructor === "MutationObserver"
                ? {
                      kind: "worker-mutation-observer",
                      dataType: {
                          kind: "handle",
                          handle: "worker-mutation-observer",
                      },
                      cpp: createMutationObserverCpp(callback),
                      impure: true,
                  }
                : {
                      kind: "worker-resize-observer",
                      cpp: `bbl::pal::create_resize_observer(${callback})`,
                      impure: true,
                  };
        }
    }
    if (ts.isCallExpression(node)) {
        const callee = context.unwrap(node.expression);
        const member = namedMember(context.checker, callee);
        if (
            !context.options.workers.namespace &&
            context.libraryGlobal(callee) === "matchMedia"
        ) {
            if (node.arguments.length !== 1)
                return context.fail(
                    node,
                    "matchMedia requires one media query string.",
                );
            requireWindowHost(context, node);
            const query = context.unwrap(argumentAt(node, 0));
            if (
                ts.isStringLiteralLike(query) &&
                !MEDIA_QUERY.represented(query.text)
            )
                return context.fail(query, MEDIA_QUERY.refusal);
            return {
                kind: "worker-media-query",
                dataType: { kind: "handle", handle: "worker-media-query" },
                cpp: MEDIA_QUERY.create(
                    context.dataLowerer.compileForSink(argumentAt(node, 0), {
                        kind: "string",
                    }),
                ),
                impure: true,
            };
        }
        if (
            member !== undefined &&
            ["addEventListener", "removeEventListener"].includes(member.name) &&
            hasDomInterface(context, member.expression, "MediaQueryList")
        ) {
            const owner = context.compileValue(member.expression);
            const event = node.arguments[0];
            const admitted =
                node.arguments.length === 2 &&
                event !== undefined &&
                ts.isStringLiteralLike(event) &&
                event.text === "change";
            const listen = (present: Value): Value | undefined => {
                if (!admitted || present.kind !== "worker-media-query")
                    return undefined;
                const callback = argumentAt(node, 1);
                if (member.name === "removeEventListener")
                    return {
                        kind: "void",
                        cpp: `${present.cpp}->remove_change_listener(${context.callbacks.platformEventCallbackIdentity(context.compileValue(callback), callback)})`,
                    };
                const compiled = context.callbacks.compilePlatformCallback(
                    callback,
                    undefined,
                    [],
                );
                return {
                    kind: "void",
                    cpp: `${present.cpp}->add_change_listener(${compiled.identity}, ${compiled.cpp})`,
                };
            };
            // A nullable query listens through the chain's presence test.
            return (
                context.dataLowerer.chainReceiverCall(
                    owner,
                    member.access,
                    node,
                    listen,
                ) ??
                context.fail(
                    node,
                    "MediaQueryList requires an admitted change listener.",
                )
            );
        }
        // A MutationObserver method call on a present observer.
        const observerCall = (
            owner: Value,
            member: NamedMember,
        ): Value | undefined => {
            if (owner.kind !== "worker-mutation-observer") return undefined;
            if (member.name === "disconnect" && !node.arguments.length)
                return { kind: "void", cpp: mutationDisconnectCpp(owner.cpp) };
            if (member.name !== "observe" || node.arguments.length !== 2)
                return context.fail(node, MUTATION_OBSERVER_REFUSALS.method);
            const element = context.compileValue(argumentAt(node, 0));
            if (element.kind !== "ui-element")
                return context.fail(node, MUTATION_OBSERVER_REFUSALS.element);
            const options = context.unwrap(argumentAt(node, 1));
            if (!ts.isObjectLiteralExpression(options))
                return context.fail(
                    options,
                    MUTATION_OBSERVER_REFUSALS.literal,
                );
            const properties: ts.PropertyAssignment[] = [];
            for (const property of options.properties) {
                if (!ts.isPropertyAssignment(property))
                    return context.fail(
                        property,
                        MUTATION_OBSERVER_REFUSALS.named,
                    );
                properties.push(property);
            }
            const observation = mutationObservation(
                properties.map(({ name, initializer }) => ({
                    name: context.propertyName(name) ?? "",
                    value:
                        initializer.kind === ts.SyntaxKind.TrueKeyword
                            ? true
                            : initializer.kind === ts.SyntaxKind.FalseKeyword
                              ? false
                              : ts.isArrayLiteralExpression(initializer)
                                ? initializer.elements.map((item) =>
                                      ts.isStringLiteralLike(item)
                                          ? item.text
                                          : undefined,
                                  )
                                : undefined,
                })),
            );
            if ("refusal" in observation) {
                const property =
                    observation.index === undefined
                        ? undefined
                        : properties[observation.index];
                // A filter refuses at its first element that is not a string.
                const item =
                    property &&
                    ts.isArrayLiteralExpression(property.initializer)
                        ? property.initializer.elements.find(
                              (each) => !ts.isStringLiteralLike(each),
                          )
                        : undefined;
                return context.fail(
                    item ?? property ?? options,
                    observation.refusal,
                );
            }
            return {
                kind: "void",
                cpp: mutationObserveCpp(
                    owner.cpp,
                    element.cpp,
                    observation,
                    (text) => context.cppString(text),
                ),
            };
        };
        if (
            member !== undefined &&
            hasDomMethod(context, member, "MutationObserver")
        )
            // A nullable observer calls through the chain's presence test.
            return context.dataLowerer.chainReceiverCall(
                context.compileValue(member.expression),
                member.access,
                node,
                (owner) => observerCall(owner, member),
            );
        // The blob promise is the call's value; an `await` the unwrap passed
        // settles it through the async lowering.
        const offscreen =
            member?.name === "getContext" ||
            (member?.name === "convertToBlob" &&
                !ts.isAwaitExpression(unwrapExpression(expression)))
                ? canvasOwner(context, member.expression)
                : undefined;
        if (offscreen && member?.name === "getContext")
            return offscreenCanvasContext(context, node, offscreen);
        if (offscreen) return offscreenCanvasBlob(context, node, offscreen);
        if (
            member !== undefined &&
            member.name === "transferControlToOffscreen" &&
            context.isCanvasElement(member.expression)
        ) {
            if (node.arguments.length)
                return context.fail(
                    node,
                    "transferControlToOffscreen accepts no arguments.",
                );
            const owner = context.compileValue(member.expression);
            if (owner.kind !== "ui-element")
                return context.fail(
                    node,
                    "Canvas transfer requires a retained Window canvas.",
                );
            return {
                kind: "offscreen-canvas",
                dataType: { kind: "handle", handle: "offscreen-canvas" },
                cpp: `bbl::pal::window_canvas(${owner.cpp})->transfer_control_to_offscreen()`,
                impure: true,
            };
        }
        if (
            member !== undefined &&
            ["observe", "unobserve", "disconnect"].includes(member.name) &&
            hasDomMethod(context, member, "ResizeObserver")
        ) {
            const owner = context.compileValue(member.expression);
            if (owner.kind === "worker-resize-observer") {
                const argument = node.arguments[0];
                if (member.name === "disconnect" && !argument)
                    return { kind: "void", cpp: `${owner.cpp}->disconnect()` };
                if (!argument || node.arguments.length !== 1)
                    return context.fail(
                        node,
                        "Resize observation requires one element.",
                    );
                const element = context.compileValue(argument);
                if (element.kind !== "ui-element")
                    return context.fail(
                        argument,
                        "Resize observation requires a retained Window element.",
                    );
                return {
                    kind: "void",
                    cpp: `${owner.cpp}->${member.name}(${element.cpp})`,
                };
            }
        }
    }
    if (
        ts.isPropertyAccessExpression(node) &&
        ["clientWidth", "clientHeight"].includes(node.name.text) &&
        context.isCanvasElement(node.expression)
    ) {
        const owner = context.compileValue(node.expression);
        if (owner.kind === "ui-element")
            return {
                kind: "number",
                dataType: { kind: "number" },
                cpp: uiCanvasClientSizeCpp(
                    owner.cpp,
                    node.name.text === "clientWidth" ? "width" : "height",
                ),
            };
    }
    if (
        ts.isPropertyAccessExpression(node) &&
        ["width", "height"].includes(node.name.text)
    ) {
        const owner = canvasOwner(context, node.expression);
        if (owner)
            return {
                kind: "number",
                cpp: `static_cast<double>(${owner.cpp}->${node.name.text}())`,
                dataType: { kind: "number" },
            };
    }
    return undefined;
}

/**
 * `canvas.getContext("2d")` on an OffscreenCanvas: its 2D context, null while
 * a WebGPU context owns the canvas (`bbl::pal::offscreen_canvas_context_2d`).
 * A WebGPU context is the engine's, and context attributes are not lowered.
 */
function offscreenCanvasContext(
    context: CanvasContext,
    call: ts.CallExpression,
    canvas: Value,
): Value {
    context.expectArgumentCount(call, 1, 2);
    if (call.arguments.length === 2)
        return context.fail(
            argumentAt(call, 1),
            "OffscreenCanvas.getContext context attributes are not lowered.",
        );
    if (context.compileStringLiteral(argumentAt(call, 0)) !== "2d")
        return context.fail(
            argumentAt(call, 0),
            "OffscreenCanvas.getContext lowers the '2d' context; a WebGPU context is the engine's.",
        );
    const type = context.dataTypes.fromTsType(
        context.checker.getTypeAtLocation(call),
        call,
    );
    if (type?.kind !== "optional" || type.inner.kind !== "offscreen-canvas-2d")
        return context.fail(
            call,
            "OffscreenCanvas.getContext('2d') requires its declared context type.",
        );
    return {
        ...context.dataLowerer.leafValue(
            `bbl::pal::offscreen_canvas_context_2d(${canvas.cpp})`,
            type,
        ),
        impure: true,
    };
}

/**
 * `canvas.convertToBlob(options)` on an OffscreenCanvas: its pixels encoded
 * on the native workers, resolving to a Blob
 * (`bbl::pal::offscreen_canvas_convert_to_blob`). The options are an object
 * literal of `type` and `quality`, read in source order.
 */
function offscreenCanvasBlob(
    context: CanvasContext,
    call: ts.CallExpression,
    canvas: Value,
): Value {
    context.expectArgumentCount(call, 0, 1);
    const receiver = context.bindings.pinValueToTemporary(
        canvas,
        "blob_canvas",
    );
    let type = "std::nullopt";
    let quality = "std::nullopt";
    const options = call.arguments[0] && context.unwrap(call.arguments[0]);
    if (options && !ts.isObjectLiteralExpression(options))
        return context.fail(
            options,
            "OffscreenCanvas.convertToBlob options require an object literal.",
        );
    for (const property of options?.properties ?? []) {
        const name = ts.isPropertyAssignment(property)
            ? propertyKey(property.name)
            : undefined;
        if (!ts.isPropertyAssignment(property) || !name)
            return context.fail(
                property,
                "OffscreenCanvas.convertToBlob options require named members.",
            );
        if (name === "type")
            type = canvasEncodeType(
                context,
                property.initializer,
                "OffscreenCanvas.convertToBlob",
            );
        else if (name === "quality")
            quality = canvasEncodeQuality(
                context,
                property.initializer,
                "OffscreenCanvas.convertToBlob",
            );
        else
            return context.fail(
                property,
                `OffscreenCanvas.convertToBlob option '${name}' is not lowered.`,
            );
    }
    context.reachFeature("image:canvas-encode", call);
    context.reachJsData();
    return {
        ...context.dataLowerer.leafValue(
            `bbl::pal::offscreen_canvas_convert_to_blob(${receiver.cpp}, ${type}, ${quality})`,
            { kind: "promise", result: { kind: "blob" } },
        ),
        impure: true,
    };
}

export function emitCanvasAssignment(
    context: CanvasContext,
    expression: ts.BinaryExpression,
): boolean {
    if (!context.options.workers) return false;
    const target = context.unwrap(expression.left);
    if (
        !ts.isPropertyAccessExpression(target) ||
        !["width", "height"].includes(target.name.text)
    )
        return false;
    const owner = canvasOwner(context, target.expression);
    if (!owner) return false;
    if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken)
        return context.fail(
            expression,
            "Canvas dimensions currently support direct assignment.",
        );
    const receiver = context.bindings.pinValueToTemporary(
        owner,
        "canvas_receiver",
        target.expression,
    );
    const value = context.compileNumber(expression.right, "double");
    context.emit({
        kind: "expression",
        code: `${offscreenCanvasSizeStoreCpp(receiver.cpp, target.name.text, value)};`,
    });
    return true;
}

/** An OffscreenCanvas's `width` or `height` store, in both pipelines. */
export function offscreenCanvasSizeStoreCpp(
    canvas: string,
    axis: string,
    value: string,
): string {
    return `${canvas}->set_${axis}(${value})`;
}
