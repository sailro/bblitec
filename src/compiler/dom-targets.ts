import ts from "typescript";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";
import { presentDataType } from "./data-types/operations.js";
import { unlessRefused } from "./compile-error.js";
import { documentEngine } from "./window-events.js";
import { declaredInDomLibrary, declaredSymbol } from "./symbols.js";
import { inheritsFrom } from "./type-facts.js";
import { isDomElementType } from "./data-types/dom-handles.js";
import { UI_CANVAS_TAB_INDEX } from "./ui-operations.js";
import { stringLiteral } from "../cpp-literals.js";

/**
 * Whether a type is members picked from DOM element interfaces
 * (`Pick<HTMLCanvasElement, "getBoundingClientRect">`): every property is
 * declared by an element interface (`isDomElementType`), so a value of it
 * is an element whatever record type stores it.
 */
export function picksElementMembers(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    const properties = checker.getNonNullableType(type).getProperties();
    return (
        properties.length > 0 &&
        properties.every((property) =>
            (property.declarations ?? []).some((declaration) => {
                const owner = ts.isInterfaceDeclaration(declaration.parent)
                    ? declaredSymbol(checker, declaration.parent.name)
                    : undefined;
                return (
                    owner !== undefined &&
                    isDomElementType(owner) &&
                    declaredInDomLibrary(property)
                );
            }),
        )
    );
}

/** Identify a declared DOM receiver without evaluating it. */
export function isDomReceiver(
    context: Pick<LoweringServices, "checker" | "libraryGlobal">,
    expression: ts.Expression,
    interfaceName: "Document" | "Window" | "HTMLStyleElement" | "SVGElement",
): boolean {
    const global =
        interfaceName === "Document"
            ? "document"
            : interfaceName === "Window"
              ? "window"
              : undefined;
    if (global && context.libraryGlobal(expression) === global) return true;
    return inheritsFrom(
        context.checker.getNonNullableType(
            context.checker.getTypeAtLocation(expression),
        ),
        (type) =>
            type.symbol?.name === interfaceName &&
            declaredInDomLibrary(type.symbol),
        { unions: "every" },
    );
}

export function isDocumentReceiver(
    context: Pick<LoweringServices, "checker" | "libraryGlobal">,
    expression: ts.Expression,
): boolean {
    return isDomReceiver(context, expression, "Document");
}

type Context = Pick<
    LoweringServices,
    | "options"
    | "defaultEngine"
    | "requireDefaultEngine"
    | "unwrap"
    | "libraryGlobal"
    | "reachFeature"
    | "fail"
>;

/**
 * Whether a value is a DOM event target, possibly optional: a retained
 * element, a stored event target or the engine canvas.
 */
export function holdsDomTarget(value: Value): boolean {
    const present = presentDataType(value.dataType);
    return (
        value.kind === "ui-element" ||
        present?.kind === "event-target" ||
        (present?.kind === "handle" && present.handle === "ui-element") ||
        (value.browserValue?.kind === "object" &&
            value.browserValue.primaryCanvas === true)
    );
}

/**
 * Whether `expression`, lowered in a discarded probe, holds a DOM event
 * target; false where it does not lower.
 */
export function probedDomTarget(
    context: Pick<
        LoweringServices,
        "compileValue" | "dataLowerer" | "probeEmission"
    >,
    expression: ts.Expression,
): boolean {
    return context.probeEmission(
        () =>
            unlessRefused(() =>
                holdsDomTarget(
                    context.dataLowerer.narrowOptional(
                        context.compileValue(expression),
                        expression,
                    ),
                ),
            ) ?? false,
        () => false,
    );
}

export function eventTargetCpp(
    context: Context,
    value: Value,
    node: ts.Node,
): string {
    context.reachFeature("input:dom", node);
    if (value.kind === "data" && value.dataType?.kind === "event-target")
        return value.cpp;
    const { target, engine } = domTargetIdentity(context, value, node);
    return `bbl::dom_target_value(${engine}, ${target})`;
}

/**
 * The native DOM target a value without event-target storage names (an
 * element, the Window, the Document or the primary canvas), and the engine
 * whose document owns it.
 */
export function domTargetIdentity(
    context: Context,
    value: Value,
    node: ts.Node,
): { target: string; engine: string } {
    const engine =
        value.engineCpp ??
        documentEngine(context, node) ??
        context.defaultEngine();
    if (!engine)
        context.fail(
            node,
            "A native event target requires its owning document.",
        );
    if (value.kind === "ui-element")
        return {
            target: `bbl::DomEventTarget::node(${value.cpp}.value)`,
            engine,
        };
    let target = value.domEventTargetCpp;
    if (!target && ts.isExpression(node)) {
        const global = context.libraryGlobal(node);
        if (global === "window" || global === "globalThis")
            target = "bbl::DomEventTarget::window()";
        if (global === "document") target = "bbl::DomEventTarget::document()";
    }
    if (
        value.browserValue?.kind === "object" &&
        value.browserValue.primaryCanvas
    )
        target = "bbl::DomEventTarget::canvas()";
    if (!target)
        context.fail(
            node,
            "This value has no represented DOM target identity.",
        );
    return { target, engine };
}

/** What an element interface's `instanceof` tests on a native DOM target. */
type ElementInterfaceTest =
    | { readonly kind: "tag"; readonly tag: string }
    | { readonly kind: "element"; readonly html: boolean }
    | { readonly kind: "svg" }
    | { readonly kind: "node" };

type WindowInterface =
    | { readonly kind: "observer" }
    | { readonly kind: "element"; readonly test: ElementInterfaceTest }
    | {
          readonly kind: "platform";
          readonly typeOf: "function" | "object" | "undefined";
      };

/**
 * The Window interfaces and objects native represents: node and element
 * interfaces `instanceof` answers by target kind, tag or namespace,
 * observers an application realm builds, and platform objects any non-worker
 * realm has (`media-streams.ts`, `web-storage.ts`), or lacks (`Request`:
 * no native call makes one, so no value is one).
 */
const WINDOW_INTERFACES: ReadonlyMap<string, WindowInterface> = new Map<
    string,
    WindowInterface
>([
    ["Node", { kind: "element", test: { kind: "node" } }],
    ["Element", { kind: "element", test: { kind: "element", html: false } }],
    ["HTMLElement", { kind: "element", test: { kind: "element", html: true } }],
    ["SVGElement", { kind: "element", test: { kind: "svg" } }],
    ...(
        [
            ["HTMLInputElement", "input"],
            ["HTMLSelectElement", "select"],
            ["HTMLOptionElement", "option"],
            ["HTMLOutputElement", "output"],
            ["HTMLTextAreaElement", "textarea"],
            ["HTMLButtonElement", "button"],
            ["HTMLCanvasElement", "canvas"],
            ["HTMLImageElement", "img"],
            ["HTMLVideoElement", "video"],
            ["HTMLLabelElement", "label"],
            ["HTMLFormElement", "form"],
            ["HTMLAnchorElement", "a"],
            ["HTMLScriptElement", "script"],
        ] as const
    ).map(([name, tag]): [string, WindowInterface] => [
        name,
        { kind: "element", test: { kind: "tag", tag } },
    ]),
    ["MutationObserver", { kind: "observer" }],
    ["ResizeObserver", { kind: "observer" }],
    ["MediaRecorder", { kind: "platform", typeOf: "function" }],
    ["MediaStream", { kind: "platform", typeOf: "function" }],
    ["sessionStorage", { kind: "platform", typeOf: "object" }],
    ["Request", { kind: "platform", typeOf: "undefined" }],
]);

export function isWindowObserver(name: string | undefined): boolean {
    return WINDOW_INTERFACES.get(name ?? "")?.kind === "observer";
}

/**
 * `typeof` of a represented Window interface or object: undefined in a
 * dedicated worker, else function (object for a platform object). Outside an
 * application realm an observer is undecided, since only that realm builds one.
 */
export function windowInterfaceTypeof(
    name: string | undefined,
    workers: { readonly namespace: string | undefined } | undefined,
): "function" | "object" | "undefined" | undefined {
    const entry = WINDOW_INTERFACES.get(name ?? "");
    if (!entry) return undefined;
    if (workers?.namespace) return "undefined";
    if (entry.kind === "platform") return entry.typeOf;
    return entry.kind === "observer" && !workers ? undefined : "function";
}

/** The tag a declared element interface names. */
export function elementInterfaceTag(name: string): string | undefined {
    const entry = WINDOW_INTERFACES.get(name);
    return entry?.kind === "element" && entry.test.kind === "tag"
        ? entry.test.tag
        : undefined;
}

/**
 * The node or element interface a `value instanceof C` test names, where
 * native answers it by the value's target (`compileDomInstanceOf`).
 */
function domInstanceOfTest(
    context: Pick<Context, "libraryGlobal">,
    expression: ts.Expression,
): (WindowInterface & { kind: "element" }) | undefined {
    if (
        !ts.isBinaryExpression(expression) ||
        expression.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword
    )
        return undefined;
    const entry = WINDOW_INTERFACES.get(
        context.libraryGlobal(expression.right) ?? "",
    );
    return entry?.kind === "element" ? entry : undefined;
}

/** Whether an expression is a node or element interface test native answers. */
export function isDomInstanceOf(
    context: Pick<Context, "libraryGlobal">,
    expression: ts.Expression,
): expression is ts.BinaryExpression {
    return domInstanceOfTest(context, expression) !== undefined;
}

/** Retained HTML element interfaces follow the element's tag and document identity. */
export function compileDomInstanceOf(
    context: Context &
        Pick<
            LoweringServices,
            "compileValue" | "emitDiscardedValue" | "cppString"
        >,
    expression: ts.Expression,
): string | undefined {
    const entry = domInstanceOfTest(context, expression);
    if (!entry || !ts.isBinaryExpression(expression)) return undefined;
    const value = context.compileValue(expression.left);
    const type = value.dataType;
    if (
        value.kind === "json-null" ||
        value.kind === "number" ||
        value.kind === "boolean" ||
        value.kind === "string"
    ) {
        context.emitDiscardedValue(value);
        return "false";
    }
    context.reachFeature("input:dom", expression);
    context.reachFeature("ui:rml", expression);
    const target =
        type?.kind === "optional" && type.inner.kind === "event-target"
            ? value.cpp
            : eventTargetCpp(context, value, expression.left);
    return elementInterfaceTestCpp(entry.test, target);
}

/** An element interface's test on a native DOM target (`bbl::DomEventTargetValue`), as both pipelines spell it. */
function elementInterfaceTestCpp(
    test: ElementInterfaceTest,
    target: string,
): string {
    switch (test.kind) {
        case "node":
            return `bbl::dom_target_is_node(${target})`;
        case "element":
            return `bbl::dom_target_is_element(${target}, ${test.html})`;
        case "svg":
            return `bbl::dom_target_is_svg(${target})`;
        case "tag":
            return `bbl::dom_target_has_tag(${target}, ${stringLiteral(test.tag)})`;
    }
}

/**
 * `target instanceof name` for a node or element interface native
 * answers by the target (`WINDOW_INTERFACES`); undefined for another name.
 */
export function domInstanceOfCpp(
    name: string,
    target: string,
): string | undefined {
    const entry = WINDOW_INTERFACES.get(name);
    return entry?.kind === "element"
        ? elementInterfaceTestCpp(entry.test, target)
        : undefined;
}

/**
 * A write the engine's drawing surface owns: the backing extent of the canvas
 * that is the surface (the window owns its size, and `canvas.width` reads
 * answer it), and `tabIndex = 0` on a canvas (keyboard focus already targets
 * the SDL surface, and a native canvas's tabIndex reads 0). Answered without
 * emitting, for writes a browser-erasure path drops too.
 */
export function isCanvasSurfaceWrite(
    context: Pick<
        LoweringServices,
        "unwrap" | "isCanvasElement" | "canvasSizeProperty" | "probeEmission"
    >,
    assignment: ts.BinaryExpression,
): boolean {
    const left = context.unwrap(assignment.left);
    if (
        assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isPropertyAccessExpression(left) ||
        !context.isCanvasElement(left.expression)
    )
        return false;
    if (left.name.text === "width" || left.name.text === "height")
        return (
            context.probeEmission(
                () => context.canvasSizeProperty(left),
                () => false,
            ) !== undefined
        );
    const right = context.unwrap(assignment.right);
    return (
        left.name.text === "tabIndex" &&
        ts.isNumericLiteral(right) &&
        Number(right.text) === UI_CANVAS_TAB_INDEX
    );
}
