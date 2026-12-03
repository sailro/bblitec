import ts from "typescript";
import { absenceOf, isAbsentValue } from "./values/model.js";
import type { LoweringServices } from "./lowering-services.js";
import { valueForKind, type Feature, type Value } from "./types.js";
import {
    domTargetIdentity,
    elementInterfaceTag,
    holdsDomTarget,
} from "./dom-targets.js";
import { presentDataType } from "./data-types/operations.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { documentEngine } from "./window-events.js";
import {
    compileBooleanOptions,
    optionalOptionMember,
    optionalOptionValue,
} from "./option-helpers.js";
import { pinCpp } from "./evaluation-order.js";
import { valueKindOf, unionMembers } from "./type-facts.js";
import { namedMember } from "./symbols.js";

type Context = Pick<
    LoweringServices,
    | "options"
    | "defaultEngine"
    | "checker"
    | "unwrap"
    | "libraryGlobal"
    | "isCanvasElement"
    | "reachFeature"
    | "fail"
    | "requireDefaultEngine"
    | "requireEngine"
    | "allocateTemporaryCppName"
    | "compileValue"
    | "conditions"
    | "compileStringLiteral"
    | "dataLowerer"
    | "dataTypes"
    | "callbacks"
    | "bindings"
    | "cppString"
    | "emit"
    | "emitDiscardedValue"
    | "probeEmission"
>;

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
    storage: {
        names: new Set(["storage"]),
        event: { cppType: "const bbl::PlatformStorageEvent&", baseView: true },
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

/** An event kind a listener family dispatches as its own. */
type FamilyEventKind = "platform-keyboard-event" | "platform-mouse-event";

/** The names of the families whose listeners receive another kind of event than `kind`. */
function namesOfOtherKinds(kind: FamilyEventKind): ReadonlySet<string> {
    return new Set(
        NAMED_FAMILIES.flatMap((family) => {
            const { event, names } = DOM_LISTENER_FAMILIES[family];
            return "kind" in event && event.kind !== kind ? [...names] : [];
        }),
    );
}

const FOREIGN_EVENT_TYPES: Readonly<
    Record<FamilyEventKind, ReadonlySet<string>>
> = {
    "platform-keyboard-event": namesOfOtherKinds("platform-keyboard-event"),
    "platform-mouse-event": namesOfOtherKinds("platform-mouse-event"),
};

/** The event member whose read carries the types its event never has (`Value.excludedStrings`). */
export const EVENT_TYPE_MEMBER = "type";

/**
 * The DOM event types an event of `kind` never has: the names of the
 * families whose listeners receive another kind of event (a pointer-family
 * listener is never dispatched a keydown). A family dispatching the base
 * Event view excludes nothing: that view may be read as either kind.
 */
export function foreignEventTypes(kind: FamilyEventKind): ReadonlySet<string> {
    return FOREIGN_EVENT_TYPES[kind];
}

/** The families an element `on<type>` handler joins. */
export type ElementHandlerFamily = {
    [F in DomListenerFamily]: (typeof DOM_LISTENER_FAMILIES)[F] extends {
        elementHandler: true;
    }
        ? F
        : never;
}[DomListenerFamily];

function isElementHandlerFamily(
    family: DomListenerFamily,
): family is ElementHandlerFamily {
    return "elementHandler" in DOM_LISTENER_FAMILIES[family];
}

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

/** The shared dispatch family a DOM event name joins, if any. */
/** The C++ type of the event a family's listener takes (`const bbl::PlatformMouseEvent&`). */
export function domListenerEventCpp(family: DomListenerFamily): string {
    return DOM_LISTENER_FAMILIES[family].event.cppType;
}

/**
 * A listener's native addition to a family (`bbl::on_dom_<family>`):
 * `prefix` its engine, target and type, then its identity, its callback,
 * its options and, under a signal, its lease (`listenerAddition`).
 */
export function domListenerOnCpp(
    family: DomListenerFamily,
    prefix: string,
    identity: string,
    listener: string,
    options: Pick<ListenerOptions, "capture" | "once" | "passive">,
    lease = "",
): string {
    return (
        `bbl::on_dom_${family}(${prefix}, ${identity}, ${listener}, ` +
        `${options.capture}, ${options.once}, ${options.passive}${lease})`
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

/** The DOM listener family an element `on<type>` handler joins, if any. */
export function elementDomHandlerFamily(
    type: string,
): ElementHandlerFamily | undefined {
    const family = domListenerFamily(type);
    return family && isElementHandlerFamily(family) && type !== "resize"
        ? family
        : undefined;
}

/**
 * Whether `type` is the load or error a script or img element fires, or
 * the error a video element fires when its source fails: a task-queued,
 * non-bubbling event of the application realm's resource loads.
 */
export function resourceLoadEvent(
    context: Pick<Context, "checker" | "options">,
    element: Value,
    receiver: ts.Expression,
    type: string,
): boolean {
    if ((type !== "error" && type !== "load") || element.kind !== "ui-element")
        return false;
    const tag =
        element.uiTag ??
        elementInterfaceTag(
            context.checker
                .getNonNullableType(context.checker.getTypeAtLocation(receiver))
                .getSymbol()?.name ?? "",
        );
    if (
        tag !== "script" &&
        tag !== "img" &&
        (tag !== "video" || type !== "error")
    )
        return false;
    if (!context.options.workers) throw new ApplicationRealmRequired();
    return true;
}

/**
 * HTML's event handler processing: a handler that returns false cancels
 * its event. Other results are discarded; a result that may be false
 * without a boolean representation refuses.
 */
export function eventHandlerResult(
    context: Pick<Context, "emit" | "emitDiscardedValue" | "fail">,
    eventCpp: string,
    site: ts.Node,
): (result: Value) => void {
    return (result) => {
        const type = result.dataType;
        const inner = type?.kind === "optional" ? type.inner : type;
        if (result.kind === "boolean" || inner?.kind === "boolean") {
            context.emit({
                kind: "open",
                code: `if ((${result.cpp}) == false) {`,
            });
            context.emit({
                kind: "expression",
                code: `${eventCpp}.prevent_default();`,
            });
            context.emit({ kind: "close", code: "}" });
            return;
        }
        if (inner?.kind === "json")
            context.fail(
                site,
                "An event handler result that may be false requires a boolean representation.",
            );
        context.emitDiscardedValue(result);
    };
}

type ListenerOptionsContext = Pick<
    Context,
    | "unwrap"
    | "checker"
    | "conditions"
    | "compileValue"
    | "cppString"
    | "allocateTemporaryCppName"
    | "emit"
    | "emitDiscardedValue"
    | "dataTypes"
    | "dataLowerer"
    | "fail"
>;

/** Flattened listener options: flag conditions and, when present, `signal`. */
export interface ListenerOptions {
    capture: string;
    once: string;
    passive: string;
    /** A `bbl::js::AbortSignal`, empty when the member is absent at run time. */
    signal?: string;
}

/** Whether a listener options operand's type declares a `signal` member. */
export function declaresListenerSignal(
    checker: ts.TypeChecker,
    expression: ts.Expression | undefined,
): boolean {
    const declares = (type: ts.Type): boolean =>
        unionMembers(type).some(
            (member) => member.getProperty("signal") !== undefined,
        );
    return (
        expression !== undefined &&
        declares(
            checker.getNonNullableType(checker.getTypeAtLocation(expression)),
        )
    );
}

/**
 * `addEventListener` options as the DOM flattens them: `capture` alone for a
 * removal; `capture`, `once`, `passive` and `signal` for an addition.
 * `passiveDefault` is the C++ condition an addition that leaves `passive`
 * undefined takes, false when absent. The native target owns that default.
 */
export function listenerOptions(
    context: ListenerOptionsContext,
    expression: ts.Expression | undefined,
    removing: boolean,
    passiveDefault?: string,
): ListenerOptions {
    const result = {
        capture: "false",
        once: "false",
        passive: passiveDefault ?? "false",
    };
    if (!expression) return result;
    if (
        valueKindOf(context.checker.getTypeAtLocation(expression)) === "boolean"
    ) {
        result.capture = context.conditions.compileCondition(expression);
        return result;
    }
    let signal: string | undefined;
    const flags = compileBooleanOptions(
        context,
        context.dataLowerer,
        expression,
        removing
            ? (["capture"] as const)
            : (["capture", "once", "passive"] as const),
        {
            subject: "Event listener options",
            member: "event option",
            forms: "a boolean or a represented options record",
            temporary: "event_option",
            ...(removing
                ? {}
                : {
                      ...(passiveDefault === undefined
                          ? {}
                          : { undefinedDefaults: { passive: passiveDefault } }),
                      consume: {
                          signal: (value: Value, present?: string) => {
                              signal = listenerSignal(
                                  context,
                                  value,
                                  expression,
                                  present,
                              );
                          },
                      },
                  }),
        },
    );
    return { ...result, ...flags, ...(signal ? { signal } : {}) };
}

/**
 * The `signal` member read once, in dictionary order, into a
 * `bbl::js::AbortSignal` that is empty while the options or the member are
 * absent; undefined when the member can only be undefined.
 */
function listenerSignal(
    context: Pick<
        Context,
        | "dataLowerer"
        | "dataTypes"
        | "fail"
        | "allocateTemporaryCppName"
        | "emit"
        | "emitDiscardedValue"
    >,
    value: Value,
    site: ts.Expression,
    present?: string,
): string | undefined {
    const stored = value.dataType;
    const optional = stored?.kind === "optional";
    const type = optional ? stored.inner : stored;
    if (isAbsentValue(value)) {
        if (absenceOf(value) === "null" || type?.kind === "null")
            return context.fail(
                site,
                "Event listener signal accepts undefined or a DOM AbortSignal, not null.",
            );
        if (present)
            context.emit({
                kind: "expression",
                code: `if (${present}) { static_cast<void>(${value.cpp}); }`,
            });
        else context.emitDiscardedValue(value);
        return undefined;
    }
    if (!stored || type?.kind !== "abort-signal")
        return context.fail(
            site,
            "Event listener signal requires the DOM AbortSignal identity.",
        );
    const signalType = context.dataTypes.cppType(type);
    const read = optional
        ? optionalOptionValue(
              optionalOptionMember(
                  context.dataLowerer,
                  value,
                  present,
                  type,
                  "listener_signals",
                  site,
              ),
              `${signalType}{}`,
          )
        : present
          ? `(${present} ? ${value.cpp} : ${signalType}{})`
          : value.cpp;
    return pinCpp(context, read, "listener_signal", `const ${signalType}`);
}

/**
 * Adds a listener through `add(lease)`: plainly, or under `signal`'s lifetime
 * when the options may carry one (`bbl::js::add_event_listener`). `lease` is
 * the trailing lease argument, `", <lease>"`, or empty.
 */
export function listenerAddition(
    signal: string | undefined,
    add: (lease: string) => string,
): string {
    return signal
        ? `bbl::js::add_event_listener(${signal}, [&](bbl::ListenerLeasePtr listener_lease) { return ${add(", std::move(listener_lease)")}; })`
        : add("");
}

/**
 * An addition's listener and options in evaluation order: options that may
 * carry a `signal`, which evaluates after the listener, pin it first.
 */
export function signalListener(
    context: ListenerOptionsContext,
    options: ts.Expression | undefined,
    listener: string,
    passiveDefault?: string,
): { listener: string; options: ListenerOptions } {
    return {
        listener: declaresListenerSignal(context.checker, options)
            ? pinCpp(context, listener, "event_listener")
            : listener,
        options: listenerOptions(context, options, false, passiveDefault),
    };
}

export function pinDetached(
    context: Pick<Context, "bindings">,
    value: Value,
    label: string,
    node?: ts.Expression,
): Value {
    const snapshot = { ...value };
    delete snapshot.nativeBinding;
    return context.bindings.pinValueToTemporary(snapshot, label, node);
}

function compileDomCallback(
    context: Pick<
        Context,
        | "allocateTemporaryCppName"
        | "callbacks"
        | "emit"
        | "emitDiscardedValue"
        | "fail"
    >,
    callback: ts.Expression,
    family: DomListenerFamily,
    engine: string,
    handler = false,
): { cpp: string; identity: string } {
    const name = context.allocateTemporaryCppName("dom_event");
    const event = DOM_LISTENER_FAMILIES[family].event;
    return context.callbacks.compilePlatformCallback(
        callback,
        { cppType: event.cppType, name },
        [
            "baseView" in event
                ? valueForKind("platform-mouse-event", {
                      cpp: `bbl::js::BaseEventRef(${name})`,
                      readOnly: true,
                      engineCpp: engine,
                      platformEventBase: true,
                  })
                : {
                      kind: event.kind,
                      cpp: name,
                      readOnly: true,
                      engineCpp: engine,
                      ...("dataType" in event
                          ? { dataType: { ...event.dataType } }
                          : {}),
                  },
        ],
        undefined,
        true,
        true,
        handler ? eventHandlerResult(context, name, callback) : undefined,
    );
}

/**
 * `element.on<type> = handler` for the shared dispatch families: the HTML
 * event handler, one non-capture listener per target and type whose
 * callback a later assignment replaces in place and `null` removes.
 */
export function emitDomEventHandler(
    context: Pick<
        Context,
        | "requireEngine"
        | "bindings"
        | "reachFeature"
        | "allocateTemporaryCppName"
        | "callbacks"
        | "emit"
        | "emitDiscardedValue"
        | "fail"
        | "cppString"
    >,
    element: Value,
    family: ElementHandlerFamily,
    type: string,
    handler: ts.Expression | undefined,
    site: ts.Expression,
): void {
    const engine = context.requireEngine(element, site);
    const owner = pinDetached(context, element, "event_target", site);
    context.reachFeature("input:dom", site);
    const listener = handler
        ? compileDomCallback(context, handler, family, engine, true).cpp
        : "{}";
    context.emit({
        kind: "expression",
        code:
            `bbl::set_dom_${family}_handler(${engine}, ` +
            `bbl::DomEventTarget::node(${owner.cpp}.value), ${context.cppString(type)}, ${listener});`,
    });
}

/** One listener path for native DOM identities; error/visibility/file services
 * retain their own payloads until they join this dispatch contract. */
export function emitDomEventListener(
    context: Context,
    call: ts.CallExpression,
    element: Value | undefined,
    callbackIdentity: (value: Value, node: ts.Node) => string,
): boolean {
    const callee = namedMember(
        context.checker,
        context.unwrap(call.expression),
    );
    if (!callee || call.arguments.length < 2 || call.arguments.length > 3)
        return false;
    const type = context.compileStringLiteral(call.arguments[0]!);
    const pageLifecycle = pageLifecycleNames.has(type);
    if (pageLifecycle && context.options.workers?.namespace !== undefined)
        context.fail(
            call,
            "Page lifecycle events dispatch at the Window, which a worker realm does not have.",
        );
    let target: string | undefined;
    let engine: string | undefined;
    let storedTarget: Value | undefined;
    if (element?.kind === "data" && element.dataType?.kind === "event-target") {
        storedTarget = element;
    } else if (element?.domEventTargetCpp) {
        ({ target, engine } = domTargetIdentity(
            context,
            element,
            callee.expression,
        ));
    } else if (element) {
        engine = context.requireEngine(element, call);
        const owner = pinDetached(
            context,
            element,
            "event_target",
            callee.expression,
        );
        target = `bbl::DomEventTarget::node(${owner.cpp}.value)`;
    } else {
        const global = context.libraryGlobal(callee.expression);
        if (global === "window" || global === "document") {
            target = `bbl::DomEventTarget::${global}()`;
            engine =
                documentEngine(context, call) ??
                context.requireDefaultEngine(call);
        } else if (context.isCanvasElement(callee.expression)) {
            target = "bbl::DomEventTarget::canvas()";
            engine = context.requireDefaultEngine(call);
        } else {
            const value = context.probeEmission(() => {
                const candidate = context.dataLowerer.narrowOptional(
                    context.compileValue(callee.expression),
                    callee.expression,
                );
                return candidate.domEventTargetCpp || holdsDomTarget(candidate)
                    ? candidate
                    : undefined;
            });
            if (presentDataType(value?.dataType)?.kind === "event-target") {
                storedTarget = value;
            } else if (value) {
                // An element, Window, Document or canvas held under any
                // name or member is the target it names.
                ({ target, engine } = domTargetIdentity(
                    context,
                    value,
                    callee.expression,
                ));
            }
        }
    }
    if (storedTarget) {
        if (storedTarget.dataType?.kind !== "event-target")
            context.fail(
                callee.expression,
                "Nullable event targets require a presence guard.",
            );
        const snapshot = pinDetached(
            context,
            storedTarget,
            "event_target",
            callee.expression,
        );
        target = `${snapshot.cpp}.target`;
        engine = `bbl::dom_target_owner(${snapshot.cpp})`;
    }
    if (!target || !engine) return false;
    if (
        pageLifecycle &&
        !storedTarget &&
        target !== "bbl::DomEventTarget::window()"
    ) {
        context.fail(
            call,
            "Page lifecycle events dispatch at the Window; a listener on another target never runs.",
        );
    }
    if (
        (type === "resize" &&
            !storedTarget &&
            target !== "bbl::DomEventTarget::window()") ||
        ((type === "focus" || type === "blur") &&
            (target === "bbl::DomEventTarget::document()" ||
                target === "bbl::DomEventTarget::canvas()"))
    )
        return false;
    // Page transitions dispatch through the pointer family's Window path.
    const resourceLoad = element
        ? resourceLoadEvent(context, element, callee.expression, type)
        : false;
    // A page lifecycle listener's target is the Window, or a stored target
    // that may be it (checked above).
    const family = resourceLoad ? "pointer" : windowListenerFamily(type);
    if (!family) return false;
    const descriptor = DOM_LISTENER_FAMILIES[family];
    if (
        "documentTarget" in descriptor &&
        !storedTarget &&
        target !== "bbl::DomEventTarget::window()" &&
        target !== "bbl::DomEventTarget::document()"
    )
        context.fail(
            call,
            "Custom event listeners require a Document or Window target.",
        );
    context.reachFeature("input:dom", call);
    if ("feature" in descriptor) context.reachFeature(descriptor.feature, call);
    const callback = call.arguments[1]!;
    context.callbacks.hoistForwardCallbackBindings(callback);
    const removing = callee.name === "removeEventListener";
    const prefix = `${engine}, ${target}, ${context.cppString(type)}`;
    if (removing) {
        const value = context.compileValue(callback);
        const pinned =
            value.kind === "data"
                ? pinDetached(context, value, "event_callback", callback)
                : value;
        const identity = callbackIdentity(pinned, callback);
        const options = listenerOptions(context, call.arguments[2], true);
        context.emit({
            kind: "expression",
            code: `${domListenerOffCpp(family, prefix, identity, options.capture)};`,
        });
        return true;
    }
    const compiled = compileDomCallback(context, callback, family, engine);
    const { listener, options } = signalListener(
        context,
        call.arguments[2],
        compiled.cpp,
        `bbl::dom_listener_passive_default(${prefix})`,
    );
    context.emit({
        kind: "expression",
        code: `${listenerAddition(options.signal, (lease) =>
            domListenerOnCpp(
                family,
                prefix,
                compiled.identity,
                listener,
                options,
                lease,
            ),
        )};`,
    });
    return true;
}
