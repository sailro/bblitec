import { stringLiteral } from "../cpp-literals.js";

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
            ["HTMLStyleElement", "style"],
            ["SVGSVGElement", "svg"],
        ] as const
    ).map(([name, tag]): [string, WindowInterface] => [
        name,
        { kind: "element", test: { kind: "tag", tag } },
    ]),
    ["MutationObserver", { kind: "observer" }],
    ["ResizeObserver", { kind: "observer" }],
    ["MediaRecorder", { kind: "platform", typeOf: "function" }],
    ["MediaStream", { kind: "platform", typeOf: "function" }],
    ["AudioContext", { kind: "platform", typeOf: "function" }],
    ["webkitAudioContext", { kind: "platform", typeOf: "undefined" }],
    ["KeyboardEvent", { kind: "platform", typeOf: "function" }],
    ["PointerEvent", { kind: "platform", typeOf: "function" }],
    ["localStorage", { kind: "platform", typeOf: "object" }],
    ["sessionStorage", { kind: "platform", typeOf: "object" }],
    ["navigator", { kind: "platform", typeOf: "object" }],
    ["location", { kind: "platform", typeOf: "object" }],
    ["document", { kind: "platform", typeOf: "object" }],
    ["performance", { kind: "platform", typeOf: "object" }],
    ["screen", { kind: "platform", typeOf: "object" }],
    ["window", { kind: "platform", typeOf: "object" }],
    ["requestIdleCallback", { kind: "platform", typeOf: "function" }],
    ["cancelIdleCallback", { kind: "platform", typeOf: "function" }],
    ["GPUAdapter", { kind: "platform", typeOf: "function" }],
    ["Request", { kind: "platform", typeOf: "undefined" }],
]);

/** Those of `WINDOW_INTERFACES` a dedicated worker's global has too. */
const WORKER_INTERFACES: ReadonlySet<string> = new Set([
    "navigator",
    "location",
    "performance",
    "GPUAdapter",
    "Request",
]);

/** Whether `name` is of the Window's global alone: a dedicated worker's has none. */
export function isWindowOnly(name: string): boolean {
    return WINDOW_INTERFACES.has(name) && !WORKER_INTERFACES.has(name);
}

/**
 * `typeof` of a represented Window interface or object, in a realm that has
 * it (`isWindowOnly`): function (object for a platform object). Outside an
 * application realm an observer is undecided, since only that realm builds one.
 */
export function windowInterfaceTypeof(
    name: string | undefined,
    applicationRealm: boolean,
): "function" | "object" | "undefined" | undefined {
    const entry = WINDOW_INTERFACES.get(name ?? "");
    if (!entry) return undefined;
    if (entry.kind === "platform") return entry.typeOf;
    return entry.kind === "observer" && !applicationRealm
        ? undefined
        : "function";
}

/** The tag a declared element interface names. */
export function elementInterfaceTag(name: string): string | undefined {
    const entry = WINDOW_INTERFACES.get(name);
    return entry?.kind === "element" && entry.test.kind === "tag"
        ? entry.test.tag
        : undefined;
}

/** An element interface's test on a native DOM target (`bbl::DomEventTargetValue`). */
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
