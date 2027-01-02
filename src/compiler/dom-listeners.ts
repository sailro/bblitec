import { type Feature } from "./types.js";

const pointerNames = new Set([
    "click",
    "dblclick",
    "mousedown",
    "mouseup",
    "mousemove",
    "mouseover",
    "mouseout",
    "mouseenter",
    "mouseleave",
    "pointerdown",
    "pointerup",
    "pointermove",
    "pointerover",
    "pointerout",
    "pointerenter",
    "pointerleave",
    "pointercancel",
    "gotpointercapture",
    "lostpointercapture",
    "wheel",
    "focus",
    "blur",
    // The bubbling pair, each dispatched after its focus or blur.
    "focusin",
    "focusout",
    "contextmenu",
    "resize",
    "scroll",
    "beforeinput",
    "input",
    "change",
    // A search field's cancel action, after its input or change.
    "search",
    "cancel",
    // A details element's disclosure change, a non-bubbling task-queued event.
    "toggle",
    // A form's submission, which a native form never makes
    // (docs/fidelity.md): the listener is kept and never runs.
    "submit",
]);

const serviceNames = new Set([
    "change",
    "input",
    "error",
    "unhandledrejection",
    "rejectionhandled",
    "visibilitychange",
    "pointerlockchange",
    "fullscreenchange",
    "fullscreenerror",
    "load",
    "DOMContentLoaded",
    "animationstart",
    "animationend",
    "animationiteration",
    "animationcancel",
    "dragstart",
    "drag",
    "dragend",
]);

/** Page lifecycle events the Window dispatches as its document unloads. */
const pageLifecycleNames = new Set(["beforeunload", "pagehide"]);

/**
 * The DOM listener families (`bbl::on_dom_<family>`/`off_dom_<family>`):
 * the types each dispatches (custom takes every type no other family or
 * service claims), its callback's event (its own value kind, or the
 * base Event view, `baseView`, its members are read through), whether an
 * element `on<type>` handler joins it, the feature a listener reaches beside
 * input:dom, and whether its listeners need a Document or Window target.
 */
const DOM_LISTENER_FAMILIES = {
    // StorageEvent adds its key, values and storageArea, the realm's
    // `localStorage`: another document shares no session's area.
    storage: {
        names: new Set(["storage"]),
        event: { cppType: "const bbl::PlatformStorageEvent&", baseView: true },
        feature: "storage:local",
    },
    keyboard: {
        names: new Set(["keydown", "keyup"]),
        event: {
            cppType: "const bbl::PlatformKeyboardEvent&",
            kind: "platform-keyboard-event",
        },
        elementHandler: true,
    },
    // GamepadEvent adds gamepad. The Window fires these as the platform
    // announces gamepads (pal_platform_events.hpp).
    gamepad: {
        names: new Set(["gamepadconnected", "gamepaddisconnected"]),
        event: { cppType: "const bbl::PlatformGamepadEvent&", baseView: true },
        feature: "input:gamepad",
    },
    pointer: {
        names: pointerNames,
        event: {
            cppType: "const bbl::PlatformMouseEvent&",
            kind: "platform-mouse-event",
        },
        elementHandler: true,
    },
    // TouchEvent adds its touch lists and modifiers. SDL finger events
    // source them (pal_platform_events.hpp).
    touch: {
        names: new Set(["touchstart", "touchmove", "touchend", "touchcancel"]),
        event: { cppType: "const bbl::PlatformTouchEvent&", baseView: true },
        elementHandler: true,
    },
    // TransitionEvent adds propertyName; the UI projection sources it.
    transition: {
        names: new Set(["transitionend"]),
        event: {
            cppType: "const bbl::PlatformTransitionEvent&",
            baseView: true,
        },
    },
    drag: {
        names: new Set(["dragenter", "dragover", "dragleave", "drop"]),
        event: { cppType: "const bbl::PlatformDragEvent&", baseView: true },
        elementHandler: true,
    },
    custom: {
        event: {
            cppType: "const bbl::PlatformCustomEvent&",
            kind: "custom-event",
            dataType: { kind: "handle", handle: "custom-event" },
        },
        feature: "data:json",
        documentTarget: true,
    },
} as const;

export type DomListenerFamily = keyof typeof DOM_LISTENER_FAMILIES;
type NamedDomListenerFamily = Exclude<DomListenerFamily, "custom">;

/** The families with names, in the order they claim a type. */
const NAMED_FAMILIES: readonly NamedDomListenerFamily[] = [
    "storage",
    "keyboard",
    "gamepad",
    "pointer",
    "touch",
    "transition",
    "drag",
];

/** These names already carry a distinct native payload/service contract. */
export function isCustomDomEventName(type: string): boolean {
    return (
        !NAMED_FAMILIES.some((family) =>
            DOM_LISTENER_FAMILIES[family].names.has(type),
        ) &&
        !serviceNames.has(type) &&
        !pageLifecycleNames.has(type)
    );
}

/** The feature a family's listener reaches beside `input:dom` (`input:gamepad`), if any. */
export function domListenerFeature(
    family: DomListenerFamily,
): Feature | undefined {
    const facts = DOM_LISTENER_FAMILIES[family];
    return "feature" in facts ? facts.feature : undefined;
}

/** The C++ type of the event a family's listener takes (`const bbl::PlatformMouseEvent&`). */
export function domListenerEventCpp(family: DomListenerFamily): string {
    return DOM_LISTENER_FAMILIES[family].event.cppType;
}

/**
 * A listener's native addition to a family (`bbl::on_dom_<family>`):
 * `prefix` its engine, target and type, then its identity, its callback,
 * and its options.
 */
export function domListenerOnCpp(
    family: DomListenerFamily,
    prefix: string,
    identity: string,
    listener: string,
    options: Pick<ListenerOptions, "capture" | "once" | "passive">,
): string {
    return (
        `bbl::on_dom_${family}(${prefix}, ${identity}, ${listener}, ` +
        `${options.capture}, ${options.once}, ${options.passive})`
    );
}

/**
 * A listener's native removal from a family (`bbl::off_dom_<family>`):
 * `prefix` its engine, target and type, then its identity and capture.
 */
export function domListenerOffCpp(
    family: DomListenerFamily,
    prefix: string,
    identity: string,
    capture: string,
): string {
    return `bbl::off_dom_${family}(${prefix}, ${identity}, ${capture})`;
}

/** An event's dispatch methods and the native event's (`event.prevent_default()`). */
export const DOM_EVENT_METHODS: ReadonlyMap<string, string> = new Map([
    ["preventDefault", "prevent_default"],
    ["stopPropagation", "stop_propagation"],
    ["stopImmediatePropagation", "stop_immediate_propagation"],
]);

/** The listener family that dispatches `type`, or undefined for a type no family does. */
export function domListenerFamily(type: string): DomListenerFamily | undefined {
    const named = NAMED_FAMILIES.find((family) =>
        DOM_LISTENER_FAMILIES[family].names.has(type),
    );
    if (named) return named;
    return isCustomDomEventName(type) ? "custom" : undefined;
}

/**
 * The family a listener for `type` on the Window joins: a page lifecycle
 * event (`beforeunload`) the pointer family's Window path, another
 * `domListenerFamily`'s.
 */
export function windowListenerFamily(
    type: string,
): DomListenerFamily | undefined {
    return pageLifecycleNames.has(type) ? "pointer" : domListenerFamily(type);
}

/** Flattened listener options: flag conditions and, when present, `signal`. */
export interface ListenerOptions {
    capture: string;
    once: string;
    passive: string;
    /** A `bbl::js::AbortSignal`, empty when the member is absent at run time. */
    signal?: string;
}
