import { domRectSnapshotCpp } from "./dom-rects.js";
import {
    engineAnimationFrameCpp,
    engineCancelCpp,
    engineIntervalCpp,
} from "./schedulers.js";
import { domPointOrigin, domScreenCtm } from "./dom-geometry.js";
import { compileWebPlatformCall } from "./web-platform.js";
import { journaled } from "./emission-transaction.js";
import { deferredCapabilityDescriptor } from "./deferred-capabilities.js";
import ts from "typescript";
import { namedMember, resolvedDomApi, type NamedMember } from "./symbols.js";
import {
    DOCUMENT_ELEMENT_FROM_POINT,
    CAPTION_ELEMENT_REFUSAL,
} from "./dom-lowerings.js";
import {
    uiComputedStyleRead,
    unrepresentedComputedStyle,
} from "./properties.js";
import { compileSyntheticEventDispatch } from "./synthetic-events.js";
import { assetPathCpp, registerUiImageAsset } from "./assets.js";
import {
    bakeCanvasReadback,
    canvasReadbackProducer,
} from "./canvas-readback.js";
import {
    compileCharacterMethod,
    type CharacterIntrinsicContext,
} from "./intrinsics/character-controller.js";
import type { LoweringServices } from "./lowering-services.js";
import { argumentAt, isOperandSelection } from "./syntax.js";
import {
    isPresentValue,
    isStringValue,
    presenceFlagCpp,
    type Value,
} from "./types.js";
import { UiProjection } from "./ui-projection.js";
import {
    nativeUiStyleProperty,
    uiGetStylePropertyCpp,
} from "./ui-style-properties.js";
import {
    uiAppendChildCpp,
    uiAppendTextCpp,
    uiClassCpp,
    uiCreateElementCpp,
    uiClassNameRefusal,
    uiElementTagRefusal,
    uiFindElementByIdCpp,
    uiMatchesElementCpp,
    uiQueryElementCpp,
    uiQueryElementsCpp,
    uiRemoveChildCpp,
    uiRemoveCpp,
    uiSetAttributeCpp,
} from "./ui-operations.js";
import {
    computedStyleElement,
    documentEngine,
    documentVisibilityAvailable,
    isDocumentFocusCall,
    requireWindowHost,
    windowErrorEventValue,
} from "./window-events.js";
import {
    declaresListenerSignal,
    emitDomEventListener,
    listenerAddition,
    pinDetached,
    signalListener,
} from "./dom-listeners.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { compileFullscreenCall } from "./fullscreen.js";
import { compileCanvasCaptureStream } from "./media-streams.js";
import { timerCancellation } from "./workers.js";
import { isDocumentReceiver } from "./dom-targets.js";
import { RETAINED_SVG_TAGS } from "./ui-authored-markup.js";
import {
    isPinnedType,
    platformHandleKind,
    type DataType,
} from "./data-types.js";
import { compileDeviceSampler } from "./intrinsics/sampler.js";
import {
    compileBooleanOptions,
    optionalOptionMember,
    optionalOptionValue,
} from "./option-helpers.js";
import { compileCustomEventDispatch } from "./custom-events.js";
import { compilePointerCapture } from "./pointer-capture.js";
import { compileDateParse, compileDateUtc } from "./dates.js";
import {
    EPOCH_MILLISECONDS_CPP,
    PERFORMANCE_MILLISECONDS_CPP,
} from "./clocks.js";
import { uiSelectorId } from "../ui-selector.js";
import {
    classifyUiQuerySelector,
    uiQuerySelectorCpp,
} from "./ui-query-selectors.js";
import { valueKindOf } from "./type-facts.js";
import {
    canvasEncodeQuality,
    canvasEncodeType,
    imageDataSource,
} from "./image-bitmaps.js";
import { receiverType } from "./dynamic-binding-storage.js";
import { knownCondition } from "./values/model.js";

type PlatformEventTarget = "window" | "document" | "canvas";

interface PlatformEventDescriptor {
    channel: string;
    parameter: "none" | "keyboard" | "mouse" | "visibility";
}

const PLATFORM_EVENT_DESCRIPTORS: Readonly<
    Record<
        PlatformEventTarget,
        Readonly<Record<string, PlatformEventDescriptor>>
    >
> = {
    window: {
        resize: { channel: "window_resize", parameter: "none" },
        keydown: { channel: "key_down", parameter: "keyboard" },
        keyup: { channel: "key_up", parameter: "keyboard" },
        pointerdown: { channel: "pointer_down", parameter: "none" },
        mousedown: { channel: "mouse_down", parameter: "mouse" },
        mouseup: { channel: "mouse_up", parameter: "mouse" },
        pointerup: { channel: "mouse_up", parameter: "mouse" },
        pointermove: { channel: "mouse_move", parameter: "mouse" },
        mousemove: { channel: "mouse_move", parameter: "mouse" },
        wheel: { channel: "mouse_wheel", parameter: "mouse" },
        pointercancel: { channel: "mouse_cancel", parameter: "mouse" },
    },
    document: {
        pointermove: { channel: "mouse_move", parameter: "mouse" },
        mousemove: { channel: "mouse_move", parameter: "mouse" },
        pointerlockchange: {
            channel: "pointer_lock_change",
            parameter: "none",
        },
        visibilitychange: {
            channel: "visibility_change",
            parameter: "visibility",
        },
    },
    canvas: {
        keydown: { channel: "key_down", parameter: "keyboard" },
        keyup: { channel: "key_up", parameter: "keyboard" },
        click: { channel: "canvas_click", parameter: "none" },
        mousedown: { channel: "mouse_down", parameter: "mouse" },
        mouseup: { channel: "mouse_up", parameter: "mouse" },
        pointerdown: { channel: "mouse_down", parameter: "mouse" },
        pointerup: { channel: "mouse_up", parameter: "mouse" },
        pointermove: { channel: "mouse_move", parameter: "mouse" },
        mousemove: { channel: "mouse_move", parameter: "mouse" },
        wheel: { channel: "mouse_wheel", parameter: "mouse" },
        pointercancel: { channel: "mouse_cancel", parameter: "mouse" },
    },
};

interface PlatformCallContext
    extends
        CharacterIntrinsicContext,
        Pick<
            LoweringServices,
            | "absenceTags"
            | "dynamicBindings"
            | "assets"
            | "assetOutputs"
            | "assetPayloads"
            | "allocateTemporaryCppName"
            | "callbackIdentity"
            | "canvasReadbackFunctions"
            | "checker"
            | "compileBoolean"
            | "conditions"
            | "callbacks"
            | "compileNumber"
            | "compileStringLiteral"
            | "compileValue"
            | "cppString"
            | "defaultEngine"
            | "dataLowerer"
            | "dataTypes"
            | "deferredCapabilities"
            | "emit"
            | "engineLifecycle"
            | "browserErasure"
            | "evaluationOrder"
            | "evaluator"
            | "expectArgumentCount"
            | "expectKind"
            | "expectSameEngine"
            | "fail"
            | "hasPresentationHost"
            | "platformDocumentHidden"
            | "probeEmission"
            | "isCanvasElement"
            | "libraryGlobal"
            | "isInFrameCallback"
            | "isNativeHostUiLookup"
            | "bindings"
            | "objectProperty"
            | "options"
            | "emitDiscardedValue"
            | "reachFeature"
            | "reachJsData"
            | "registerNativeBinding"
            | "assetRegistry"
            | "requireDefaultEngine"
            | "requireEngine"
            | "requirePresentationHost"
            | "symbols"
            | "userFunctions"
            | "unwrap"
            | "useNativeValue"
        > {}

/**
 * An operation on a value that may be absent (an element a lookup may not
 * have found): it runs only when present, else yields `absent`.
 */
function whenPresent(
    value: Value,
    operation: string,
    absent = "static_cast<void>(0)",
): string {
    const found = presenceFlagCpp(value);
    return found ? `(${found} ? ${operation} : ${absent})` : operation;
}

export class PlatformCalls {
    public constructor(
        private readonly context: PlatformCallContext,
        private readonly ui: UiProjection,
    ) {}

    /**
     * A spread of a retained element list, snapshotted before the call, as
     * JavaScript spreads it before inserting.
     */
    private uiElementSpread(argument: ts.SpreadElement): {
        spread: string;
        element: DataType;
    } {
        const list = this.context.compileValue(argument.expression);
        const type = list.dataType;
        if (
            list.kind !== "data" ||
            type?.kind !== "vector" ||
            type.element.kind !== "handle" ||
            type.element.handle !== "ui-element"
        )
            this.context.fail(
                argument,
                "A spread of retained UI nodes requires an element array.",
            );
        return {
            element: type.element,
            spread: this.context.bindings.pinValueToTemporary(
                {
                    kind: "data",
                    dataType: type,
                    cpp: `bbl::js::array_slice(${list.cpp}, 0.0, std::numeric_limits<double>::infinity())`,
                },
                "append_spread",
                argument.expression,
            ).cpp,
        };
    }

    /**
     * The focus-visible flag `focus(options)` passes: `focusVisible` when
     * given, else the default. Native focus never scrolls, which is what
     * `preventScroll: true` asks and what a plain native `focus()` does.
     */
    private focusVisibleOption(
        options: ts.Expression | undefined,
    ): string | undefined {
        return compileBooleanOptions(
            this.context,
            this.context.dataLowerer,
            options,
            ["focusVisible"] as const,
            {
                subject: "Focus options",
                member: "focus option",
                forms: "a represented options record",
                temporary: "focus_option",
                undefinedDefaults: { focusVisible: true },
            },
        ).focusVisible;
    }

    /**
     * `canvas.toDataURL(type, quality)`: the canvas's composed pixels as a
     * PNG, or a JPEG at `quality` (`ui_canvas_to_data_url`).
     */
    private compileCanvasDataUrl(
        element: Value,
        call: ts.CallExpression,
    ): Value {
        this.context.expectArgumentCount(call, 0, 2);
        const [typeArgument, qualityArgument] = call.arguments;
        this.context.reachFeature("image:canvas-encode", call);
        const type = canvasEncodeType(
            this.context,
            typeArgument,
            "canvas.toDataURL",
        );
        const quality = canvasEncodeQuality(
            this.context,
            qualityArgument,
            "canvas.toDataURL",
        );
        return {
            kind: "string",
            cpp: `bbl::ui_canvas_to_data_url(${this.context.requireEngine(element, call)}, ${element.cpp}, ${type}, ${quality})`,
        };
    }

    /**
     * `getContext("2d", attributes)`: `willReadFrequently` only hints how
     * often pixels are read back, which nothing native configures. Other
     * attributes change the backing store (`alpha: false` is opaque) and
     * refuse.
     */
    private expectCanvasContextHints(attributes: ts.Expression): void {
        const literal = this.context.unwrap(attributes);
        if (!ts.isObjectLiteralExpression(literal))
            return this.context.fail(
                attributes,
                "Canvas context attributes must be an object literal.",
            );
        for (const property of literal.properties) {
            if (
                !ts.isPropertyAssignment(property) ||
                !ts.isIdentifier(property.name) ||
                property.name.text !== "willReadFrequently"
            )
                this.context.fail(
                    property,
                    "Only the willReadFrequently canvas context attribute is represented.",
                );
            this.context.emitDiscardedValue(
                this.context.compileValue(property.initializer),
            );
        }
    }

    /**
     * `element.scrollIntoView(alignToTop | options)`: the options' string
     * members are read once in source order; the native call converts them
     * as WebIDL enums, throwing TypeError for other values.
     */
    private compileScrollIntoView(
        call: ts.CallExpression,
        callee: NamedMember,
        element: Value,
    ): Value {
        const target = pinDetached(
            this.context,
            element,
            "scroll_target",
            callee.expression,
        );
        const engine = this.context.requireEngine(target, call);
        const argument = call.arguments[0];
        const type = argument
            ? this.context.checker.getTypeAtLocation(argument)
            : undefined;
        if (!argument || (type && valueKindOf(type) === "boolean")) {
            const top = argument
                ? this.context.compileBoolean(argument)
                : "true";
            return {
                kind: "void",
                cpp: `bbl::ui_scroll_into_view(${engine}, ${target.cpp}, ${top})`,
            };
        }
        const defaults = {
            block: "start",
            inline: "nearest",
            behavior: "auto",
        };
        const members: Partial<Record<keyof typeof defaults, string>> = {};
        const consume =
            (name: keyof typeof defaults) =>
            (value: Value, present?: string): void => {
                members[name] = optionalOptionValue(
                    optionalOptionMember(
                        this.context.dataLowerer,
                        value,
                        present,
                        { kind: "string" },
                        "scroll_option",
                        argument,
                    ),
                    `std::string(${this.context.cppString(defaults[name])})`,
                );
            };
        compileBooleanOptions(
            this.context,
            this.context.dataLowerer,
            argument,
            [] as const,
            {
                subject: "scrollIntoView options",
                member: "scrollIntoView option",
                forms: "a represented options record",
                temporary: "scroll_options",
                consume: {
                    block: consume("block"),
                    inline: consume("inline"),
                    behavior: consume("behavior"),
                },
            },
        );
        const member = (name: keyof typeof defaults): string =>
            members[name] ?? this.context.cppString(defaults[name]);
        return {
            kind: "void",
            cpp: `bbl::ui_scroll_into_view(${engine}, ${target.cpp}, ${member("block")}, ${member("inline")}, ${member("behavior")})`,
        };
    }

    /**
     * `scene._beforeRender.push(callback)`, `.indexOf(callback)` and
     * `.splice(index, count)`: the scene's before-render list
     * (`SceneState::before_render`), its entries keyed by callback identity,
     * through the scene-list helpers lowered libraries share (`runtime.hpp`).
     */
    private compileSceneBeforeRenderList(
        call: ts.CallExpression,
    ): Value | undefined {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        const hooks =
            callee && namedMember(this.context.checker, callee.expression);
        if (
            !callee ||
            hooks?.name !== "_beforeRender" ||
            !isPinnedType(
                this.context.checker.getTypeAtLocation(hooks.expression),
                ["SceneContext"],
            )
        )
            return undefined;
        const sceneNode = hooks.expression;
        const scene = this.context.compileValue(sceneNode);
        this.context.expectKind(scene, "scene", sceneNode);
        const list = `${this.context.bindings.pinValueToTemporary(scene, "scene", sceneNode).cpp}.state->before_render`;
        switch (callee.name) {
            case "push": {
                this.context.expectArgumentCount(call, 1, 1);
                const delta =
                    this.context.allocateTemporaryCppName("frame_delta");
                const compiled = this.context.callbacks.compilePlatformCallback(
                    argumentAt(call, 0),
                    { cppType: "double", name: delta },
                    [{ kind: "number", cpp: delta }],
                );
                return {
                    kind: "number",
                    cpp: `bbl::scene_list_push(${list}, bbl::js::Callback<void(double)>(static_cast<std::size_t>(${compiled.identity}), ${compiled.cpp}))`,
                    impure: true,
                };
            }
            case "indexOf": {
                this.context.expectArgumentCount(call, 1, 1);
                const identity = this.platformEventCallbackIdentity(
                    this.context.compileValue(argumentAt(call, 0)),
                    argumentAt(call, 0),
                );
                return {
                    kind: "number",
                    cpp: `bbl::scene_list_index_of(${list}, static_cast<std::size_t>(${identity}))`,
                    impure: true,
                };
            }
            case "splice": {
                this.context.expectArgumentCount(call, 2, 2);
                const start = this.context.compileNumber(
                    argumentAt(call, 0),
                    "double",
                );
                const count = this.context.compileNumber(
                    argumentAt(call, 1),
                    "double",
                );
                return {
                    kind: "void",
                    cpp: `bbl::scene_list_splice(${list}, ${start}, ${count})`,
                };
            }
            default:
                return this.context.fail(
                    callee.key,
                    `scene._beforeRender.${callee.name} is not lowered natively.`,
                );
        }
    }

    /** Platform-backed browser APIs that remain ordinary expression values. */
    public compilePlatformCall(call: ts.CallExpression): Value | undefined {
        const beforeRender = this.compileSceneBeforeRenderList(call);
        if (beforeRender) return beforeRender;
        const web = compileWebPlatformCall(this.context, call);
        if (web) return web;
        const fullscreen = compileFullscreenCall(
            this.context.dataLowerer,
            this.ui,
            call,
        );
        if (fullscreen) return fullscreen;
        if (this.emitPlatformEventListener(call))
            return { kind: "void", cpp: "" };
        const styled = computedStyleElement(this.context, call);
        if (styled) {
            this.context.expectArgumentCount(call, 1, 1);
            const element = this.ui.compileUiElementReceiver(styled);
            if (element?.kind !== "ui-element")
                this.context.fail(
                    styled,
                    "getComputedStyle requires a retained element.",
                );
            this.context.reachFeature("ui:rml", call);
            return { ...element, uiComputedStyle: true };
        }
        const unwrappedCallee = this.context.unwrap(call.expression);
        const callee = namedMember(this.context.checker, unwrappedCallee);
        if (callee) {
            const typeName = receiverType(this.context, callee.expression)
                .getSymbol()
                ?.getName();
            if (
                typeName === "PhysicsCharacterController" ||
                typeName === "CharacterCollisionObservable"
            ) {
                const owner = this.context.compileValue(callee.expression);
                const result = compileCharacterMethod(
                    this.context,
                    call,
                    owner,
                    callee.name,
                );
                if (result) return result;
            }
        }
        if (
            callee?.name === "addEventListener" &&
            !this.context.browserErasure.isBrowserOnlyExpression(
                callee.expression,
            )
        ) {
            const owner = this.context.compileValue(callee.expression);
            if (owner.kind === "gpu-device") {
                this.context.expectArgumentCount(call, 2, 2);
                if (
                    this.context.compileStringLiteral(argumentAt(call, 0)) !==
                    "uncapturederror"
                )
                    this.context.fail(
                        call,
                        "Only GPU uncapturederror listeners are represented.",
                    );
                this.context.reachFeature("engine:device-recovery", call);
                const message =
                    this.context.allocateTemporaryCppName("gpu_error");
                const value: Value = {
                    kind: "record",
                    cpp: "",
                    recordProperties: {
                        error: {
                            kind: "record",
                            cpp: "",
                            recordProperties: {
                                message: {
                                    kind: "string",
                                    cpp: message,
                                    dataType: { kind: "string" },
                                },
                            },
                        },
                    },
                };
                const callback = this.context.callbacks.compilePlatformCallback(
                    argumentAt(call, 1),
                    { cppType: "const std::string&", name: message },
                    [value],
                    undefined,
                    false,
                    false,
                );
                return {
                    kind: "void",
                    cpp: `bbl::add_gpu_error_listener(${owner.cpp}, ${callback.cpp})`,
                };
            }
        }
        if (callee?.name === "createSampler" || callee?.name === "createView") {
            const kind = platformHandleKind(
                receiverType(this.context, callee.expression),
            );
            if (kind === "gpu-device" && callee.name === "createSampler")
                return compileDeviceSampler(
                    this.context,
                    call,
                    this.context.compileValue(callee.expression),
                );
            // A view with no descriptor: the whole texture, a new object.
            if (kind === "gpu-texture" && callee.name === "createView") {
                this.context.expectArgumentCount(call, 0, 0);
                const texture = this.context.compileValue(callee.expression);
                this.context.expectKind(
                    texture,
                    "gpu-texture",
                    callee.expression,
                );
                const engine = this.context.requireEngine(texture, call);
                return {
                    kind: "gpu-texture-view",
                    cpp: `bbl::create_texture_view(${engine}, ${texture.cpp})`,
                    engineCpp: engine,
                    dataType: { kind: "handle", handle: "gpu-texture-view" },
                };
            }
        }
        if (callee?.name === "disable") {
            const owner = this.context.compileValue(callee.expression);
            if (owner.kind === "device-recovery") {
                this.context.expectArgumentCount(call, 0, 0);
                return {
                    kind: "void",
                    cpp: `bbl::disable_device_recovery(${owner.cpp})`,
                };
            }
        }
        if (callee) {
            const dispatched =
                compileSyntheticEventDispatch(this.context, call) ??
                compileCustomEventDispatch(this.context, call) ??
                compilePointerCapture(this.context, this.ui, call);
            if (dispatched) return dispatched;
            // A selected receiver (`(head ?? box).appendChild(i)`) lowers
            // before the method is known: a method this lowering leaves to
            // another drops it, so its effects never repeat.
            const value = isOperandSelection(
                this.context.unwrap(callee.expression),
            )
                ? this.context.probeEmission(() =>
                      this.compileUiCall(call, callee),
                  )
                : this.compileUiCall(call, callee);
            if (value) return value;
        }
        // Bare or through the global object (`window.clearTimeout`): the
        // same library function either way.
        const global = this.context.libraryGlobal(unwrappedCallee);
        if (global !== undefined) {
            if (global === "isFinite" || global === "isNaN") {
                this.context.expectArgumentCount(call, 1, 1);
                return {
                    kind: "boolean",
                    cpp:
                        `std::${global === "isNaN" ? "isnan" : "isfinite"}(` +
                        `${this.context.compileNumber(argumentAt(call, 0), "double")})`,
                };
            }
            if (global === "setInterval") {
                this.context.expectArgumentCount(call, 2, 2);
                const engine = this.context.requireDefaultEngine(call);
                const callback = this.context.callbacks.compileFrameCallback(
                    argumentAt(call, 0),
                    "interval",
                );
                const delay = this.context.compileNumber(
                    argumentAt(call, 1),
                    "double",
                );
                return {
                    kind: "number",
                    cpp: engineIntervalCpp(engine, callback, delay),
                    impure: true,
                };
            }
            if (global === "clearInterval") {
                this.context.expectArgumentCount(call, 1, 1);
                const engine = this.context.requireDefaultEngine(call);
                return {
                    kind: "void",
                    cpp: timerCancellation(
                        this.context,
                        argumentAt(call, 0),
                        (identifier) =>
                            engineCancelCpp("interval", engine, identifier),
                    ),
                };
            }
            if (global === "clearTimeout") {
                this.context.expectArgumentCount(call, 1, 1);
                const engine = this.context.requireDefaultEngine(call);
                return {
                    kind: "void",
                    cpp: timerCancellation(
                        this.context,
                        argumentAt(call, 0),
                        (identifier) =>
                            engineCancelCpp("timeout", engine, identifier),
                    ),
                };
            }
        }
        if (!callee) {
            return undefined;
        }
        const receiver = this.context.unwrap(callee.expression);
        const textureOwner =
            callee.name === "destroy" && call.arguments.length === 0
                ? namedMember(this.context.checker, receiver)
                : undefined;
        if (textureOwner?.name === "texture") {
            const texture = this.context.compileValue(textureOwner.expression);
            if (texture.kind === "texture") {
                if (texture.textureStorage !== "render") {
                    // File and pixel textures are immutable engine assets;
                    // only createRenderTexture2D exposes a live GPU target
                    // whose WebGPU destroy call has observable lifetime.
                    return { kind: "void", cpp: "" };
                }
                return {
                    kind: "void",
                    cpp:
                        `bbl::dispose_sprite_render_texture(` +
                        `${texture.engineCpp ?? this.context.requireDefaultEngine(call)}, ` +
                        `${texture.cpp})`,
                };
            }
        }
        if (
            callee.name === "now" &&
            call.arguments.length === 0 &&
            this.context.libraryGlobal(receiver) === "performance"
        ) {
            return {
                kind: "number",
                cpp: PERFORMANCE_MILLISECONDS_CPP,
                impure: true,
            };
        }
        if (
            callee.name === "parse" &&
            this.context.libraryGlobal(receiver) === "Date"
        )
            return compileDateParse(this.context.dataLowerer, call);
        if (
            callee.name === "UTC" &&
            this.context.libraryGlobal(receiver) === "Date"
        )
            return compileDateUtc(this.context.dataLowerer, call);
        if (
            callee.name === "now" &&
            call.arguments.length === 0 &&
            this.context.libraryGlobal(receiver) === "Date"
        ) {
            return {
                kind: "number",
                cpp: EPOCH_MILLISECONDS_CPP,
                impure: true,
            };
        }
        if (
            callee.name === "preventDefault" ||
            callee.name === "stopPropagation" ||
            callee.name === "stopImmediatePropagation" ||
            callee.name === "composedPath"
        ) {
            const platformEvent = ts.isIdentifier(receiver)
                ? this.context.bindings.lookupOptional(receiver)
                : ts.isPropertyAccessExpression(receiver) ||
                    ts.isElementAccessExpression(receiver)
                  ? this.context.compileValue(receiver)
                  : undefined;
            if (
                callee.name === "composedPath" &&
                (platformEvent?.kind === "platform-keyboard-event" ||
                    platformEvent?.kind === "platform-mouse-event" ||
                    platformEvent?.kind === "custom-event" ||
                    platformEvent?.kind === "dom-event")
            ) {
                this.context.expectArgumentCount(call, 0, 0);
                this.context.reachFeature("input:dom", call);
                this.context.reachJsData();
                return {
                    kind: "data",
                    cpp: `bbl::dom_event_composed_path(${platformEvent.cpp})`,
                    dataType: {
                        kind: "vector",
                        element: { kind: "event-target" },
                    },
                    impure: true,
                };
            }
            if (
                platformEvent?.kind === "platform-keyboard-event" ||
                platformEvent?.kind === "platform-mouse-event" ||
                platformEvent?.kind === "custom-event" ||
                platformEvent?.kind === "dom-event" ||
                platformEvent?.nativeErrorEvent
            ) {
                if (call.arguments.length)
                    this.context.fail(
                        call,
                        `Event.${callee.name} accepts no arguments.`,
                    );
                if (
                    platformEvent.nativeErrorEvent &&
                    callee.name !== "preventDefault"
                )
                    this.context.fail(
                        call,
                        "Application error propagation methods are not represented.",
                    );
                const method =
                    callee.name === "preventDefault"
                        ? "prevent_default"
                        : callee.name === "stopPropagation"
                          ? "stop_propagation"
                          : "stop_immediate_propagation";
                return {
                    kind: "void",
                    cpp: `${platformEvent.cpp}.${method}()`,
                };
            }
        }
        // The receiver the render surface stands for: a canvas a name holds,
        // or the erased primary canvas a record field holds (`deps.canvas`).
        const renderCanvas = (): boolean => {
            if (ts.isIdentifier(receiver))
                return this.context.isCanvasElement(receiver);
            const field =
                this.context.browserErasure.browserRecordField(receiver);
            return (
                field?.browserValue?.kind === "object" &&
                field.browserValue.primaryCanvas === true
            );
        };
        if (
            callee.name === "focus" &&
            call.arguments.length === 0 &&
            renderCanvas()
        ) {
            return {
                kind: "void",
                cpp: `bbl::focus_canvas(${this.context.requireDefaultEngine(call)})`,
            };
        }
        if (
            callee.name === "requestPointerLock" &&
            call.arguments.length === 0 &&
            renderCanvas()
        ) {
            return {
                kind: "void",
                cpp: `bbl::request_pointer_lock(${this.context.requireDefaultEngine(call)})`,
            };
        }
        if (
            callee.name === "exitPointerLock" &&
            call.arguments.length === 0 &&
            this.context.libraryGlobal(receiver) === "document"
        ) {
            return {
                kind: "void",
                cpp: `bbl::exit_pointer_lock(${this.context.requireDefaultEngine(call)})`,
            };
        }
        // The Window's input focus, where a document answers.
        if (
            isDocumentFocusCall(this.context, call) &&
            documentVisibilityAvailable(this.context)
        )
            return { kind: "boolean", cpp: "bbl::document_has_focus()" };
        return undefined;
    }

    /** Whether a named RAF callback explicitly schedules itself again. */
    private animationFrameCallbackRearmsItself(
        expression: ts.Expression,
    ): boolean {
        const callback = this.context.unwrap(expression);
        if (!ts.isIdentifier(callback)) return false;
        const symbol = this.context.symbols.valueSymbol(callback);
        if (!symbol) return false;
        const declaration = symbol.valueDeclaration;
        let functionNode: ts.FunctionLikeDeclaration | undefined;
        if (
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            declaration.initializer
        ) {
            const initializer = this.context.unwrap(declaration.initializer);
            if (
                ts.isArrowFunction(initializer) ||
                ts.isFunctionExpression(initializer)
            ) {
                functionNode = initializer;
            }
        } else if (
            declaration &&
            (ts.isFunctionDeclaration(declaration) ||
                ts.isFunctionExpression(declaration))
        ) {
            // A function declaration, or a named function expression's own name.
            functionNode = declaration;
        }
        if (!functionNode?.body) return false;

        let rearmed = false;
        const visit = (node: ts.Node): void => {
            if (rearmed) return;
            if (node !== functionNode && ts.isFunctionLike(node)) return;
            if (ts.isCallExpression(node)) {
                const callee = this.context.unwrap(node.expression);
                const argument = node.arguments[0]
                    ? this.context.unwrap(node.arguments[0])
                    : undefined;
                if (
                    this.context.libraryGlobal(callee) ===
                        "requestAnimationFrame" &&
                    argument &&
                    ts.isIdentifier(argument) &&
                    this.context.symbols.valueSymbol(argument) === symbol
                ) {
                    rearmed = true;
                    return;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(functionNode.body);
        return rearmed;
    }

    /**
     * Registers an application-owned browser animation loop on the native
     * frame conductor. Browser RAF callbacks run in registration order. A
     * callback registered before `startEngine` therefore updates before the
     * engine-owned render callback, while one registered after the awaited
     * start (the platformer conductor) runs after rendering and affects the
     * following frame. Native startup itself remains deferred because its
     * platform loop blocks.
     *
     * A recursive request inside the callback only re-arms the browser
     * callback; the conductor is already recurring, so that call emits
     * nothing. The callback belongs to the engine frame conductor, so
     * scene-less applications do not fabricate a SceneContext that would
     * select the wrong native renderer.
     */
    public compileAnimationFrameCall(
        call: ts.CallExpression,
    ): Value | undefined {
        this.context.expectArgumentCount(call, 1, 1);
        const argument = this.context.unwrap(argumentAt(call, 0));
        const stored = ts.isIdentifier(argument)
            ? this.context.bindings.lookupOptional(argument)
            : undefined;
        // A materialized callback retains its own requeue operation, including
        // conditional schedules and synchronous priming calls.
        const recurring =
            !(stored?.kind === "callback" && stored.cpp.length > 0) &&
            this.animationFrameCallbackRearmsItself(argumentAt(call, 0));
        const nested = this.context.isInFrameCallback();
        if (nested && recurring) {
            return { kind: "void", cpp: "" };
        }
        // Without an engine or a presentation host, frames come from the
        // Window application's repaint clock.
        if (!this.context.defaultEngine() && !this.context.options.workers)
            throw new ApplicationRealmRequired();
        const engine = this.context.requireDefaultEngine(call);
        const callback = this.context.callbacks.compileFrameCallback(
            argumentAt(call, 0),
            "timestamp",
        );
        if (!recurring) {
            return {
                kind: "void",
                cpp: engineAnimationFrameCpp(engine, callback),
            };
        }
        this.requireCompatibleFrameConductor("persistent", call);
        const callbacks = this.context.engineLifecycle.engineHasStarted()
            ? "post_render_animation_frame_callbacks"
            : "animation_frame_callbacks";
        return {
            kind: "void",
            cpp: `${engine}.${callbacks}.push_back(${callback})`,
        };
    }

    @journaled private accessor frameConductorOwner:
        "manager" | "persistent" | undefined;

    public requireCompatibleFrameConductor(
        owner: "manager" | "persistent",
        site: ts.Node,
    ): void {
        if (this.frameConductorOwner && this.frameConductorOwner !== owner) {
            this.context.fail(
                site,
                "Autonomous animation managers cannot share a program with a persistent application RAF loop; that loop must retain its source requeue before the two callback orders can compose.",
            );
        }
        this.frameConductorOwner = owner;
    }

    public emitPlatformEventListener(
        call: ts.CallExpression,
        preparedElement?: Value,
    ): boolean {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (
            !callee ||
            (callee.name !== "addEventListener" &&
                callee.name !== "removeEventListener")
        ) {
            return false;
        }
        if (
            this.context.options.deferredCapabilities &&
            deferredCapabilityDescriptor(this.context.checker, call)
        )
            return false;
        if (!preparedElement && callee.access.questionDotToken) {
            const type = this.context.dataLowerer.dataTypeAt(callee.expression);
            if (
                type?.kind === "optional" &&
                (type.inner.kind === "event-target" ||
                    type.inner.kind === "struct" ||
                    (type.inner.kind === "handle" &&
                        type.inner.handle === "ui-element"))
            ) {
                const owner = this.context.probeEmission(() => {
                    const value = this.context.compileValue(callee.expression);
                    const stored =
                        value.dataType?.kind === "optional"
                            ? value.dataType.inner
                            : value.dataType;
                    return value.kind === "json-null" ||
                        value.kind === "ui-element" ||
                        value.domEventTargetCpp !== undefined ||
                        stored?.kind === "event-target" ||
                        (stored?.kind === "handle" &&
                            stored.handle === "ui-element")
                        ? value
                        : undefined;
                });
                if (!owner) return false;
                if (owner.kind === "json-null") {
                    this.context.emitDiscardedValue(owner);
                    return true;
                }
                if (isPresentValue(owner))
                    return this.emitPlatformEventListener(call, owner);
                const result = this.context.dataLowerer.optionalAccess(
                    owner,
                    call,
                    (element) =>
                        this.emitPlatformEventListener(call, element)
                            ? { kind: "void", cpp: "" }
                            : undefined,
                );
                if (!result) return false;
                this.context.emitDiscardedValue(result);
                return true;
            }
        }
        const removing = callee.name === "removeEventListener";
        const uiElement =
            preparedElement ??
            this.ui.compileUiElementReceiver(callee.expression);
        if (
            this.context.probeEmission(() =>
                emitDomEventListener(
                    this.context,
                    call,
                    uiElement,
                    (value, node) =>
                        this.platformEventCallbackIdentity(value, node),
                )
                    ? true
                    : undefined,
            )
        )
            return true;
        if (uiElement) {
            if (removing) return false;
            this.context.expectArgumentCount(call, 2, 2);
            const event = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            if (uiElement.uiFileInput && event === "input")
                this.context.fail(
                    argumentAt(call, 0),
                    "A native file input dispatches only change.",
                );
            if (event === "change") {
                if (!this.ui.isUiFormControl(uiElement, callee.expression)) {
                    this.context.fail(
                        argumentAt(call, 0),
                        "The native 'change' event requires a retained form control.",
                    );
                }
                if (uiElement.uiFileInput)
                    this.context.reachFeature("browser:file", call);
            }
            const mappedEvent =
                event === "pointerdown"
                    ? "mousedown"
                    : event === "pointerup"
                      ? "mouseup"
                      : event === "pointermove"
                        ? "mousemove"
                        : event === "pointercancel"
                          ? "mouseout"
                          : event;
            if (
                event !== "click" &&
                event !== "focus" &&
                event !== "mousedown" &&
                event !== "pointerdown" &&
                event !== "pointerup" &&
                event !== "pointermove" &&
                event !== "pointercancel" &&
                event !== "change" &&
                event !== "input" &&
                event !== "contextmenu"
            ) {
                this.context.fail(
                    argumentAt(call, 0),
                    `Native UI elements do not support the '${event}' event.`,
                );
            }
            const callback = argumentAt(call, 1);
            this.context.callbacks.hoistForwardCallbackBindings(callback);
            const engine = this.context.requireEngine(uiElement, call);
            if (event === "contextmenu") {
                // Native has no browser context menu to suppress.
                return true;
            }
            this.context.emit({
                kind: "expression",
                code:
                    event === "click"
                        ? `bbl::ui_on_click(${engine}, ${uiElement.cpp}, ${
                              this.context.callbacks.compilePlatformCallback(
                                  callback,
                                  undefined,
                                  [],
                                  undefined,
                                  true,
                                  false,
                              ).cpp
                          });`
                        : `bbl::ui_on_event(${engine}, ${uiElement.cpp}, ${this.context.cppString(mappedEvent)}, ${this.ui.compileUiElementCallback(callback)});`,
            });
            return true;
        }
        if (!ts.isIdentifier(callee.expression)) return false;
        const target =
            this.context.libraryGlobal(callee.expression) ??
            (this.context.isCanvasElement(callee.expression)
                ? "canvas"
                : undefined);
        if (
            target !== "window" &&
            target !== "document" &&
            target !== "canvas"
        ) {
            return false;
        }
        if (call.arguments.length < 2 || call.arguments.length > 3) {
            this.context.fail(
                call,
                "Platform event listeners require an event name, callback, and optional options record.",
            );
        }
        const event = this.context.evaluator.staticTextValue(
            argumentAt(call, 0),
        );
        const callback = argumentAt(call, 1);
        this.context.callbacks.hoistForwardCallbackBindings(callback);
        let once = false;
        // Options that may carry a signal lower as a dictionary; others stay static.
        const signalOptions =
            !removing &&
            declaresListenerSignal(this.context.checker, call.arguments[2]);
        if (!removing && call.arguments[2] && !signalOptions) {
            const options = this.context.unwrap(call.arguments[2]);
            if (!ts.isObjectLiteralExpression(options)) {
                this.context.fail(
                    options,
                    "Native event listener options require a static object literal.",
                );
            }
            const onceExpression = this.context.objectProperty(options, "once");
            if (onceExpression) {
                const compiled =
                    this.context.conditions.compileCondition(onceExpression);
                if (knownCondition(compiled) === undefined) {
                    this.context.fail(
                        onceExpression,
                        "The event listener 'once' option must be static.",
                    );
                }
                once = knownCondition(compiled) === true;
            }
        }
        if (
            target === "window" &&
            this.context.options.workers &&
            (event === "error" || event === "unhandledrejection")
        ) {
            requireWindowHost(this.context, call);
            const rejection = event === "unhandledrejection";
            if (removing) {
                const identity = this.platformEventCallbackIdentity(
                    this.context.compileValue(callback),
                    callback,
                );
                this.context.emit({
                    kind: "expression",
                    code: `bbl::pal::window_off_application_error(${rejection}, ${identity});`,
                });
            } else {
                const name =
                    this.context.allocateTemporaryCppName("application_error");
                const listener = this.context.callbacks.compilePlatformCallback(
                    callback,
                    { cppType: "bbl::pal::ApplicationErrorEvent&", name },
                    [windowErrorEventValue(this.context, name, rejection)],
                );
                const added = signalOptions
                    ? signalListener(
                          this.context,
                          call.arguments[2],
                          listener.cpp,
                      )
                    : undefined;
                this.context.emit({
                    kind: "expression",
                    code: `${listenerAddition(
                        added?.options.signal,
                        (lease) =>
                            `bbl::pal::window_on_application_error(${rejection}, ${listener.identity}, ` +
                            `${added?.listener ?? listener.cpp}, ${added?.options.once ?? once}${lease})`,
                    )};`,
                });
            }
            return true;
        }
        if (target === "document" && event === "fullscreenchange") {
            requireWindowHost(this.context, call);
            if (removing) {
                const identity = this.platformEventCallbackIdentity(
                    this.context.compileValue(callback),
                    callback,
                );
                this.context.emit({
                    kind: "expression",
                    code: `bbl::pal::window_off_fullscreen_change(${identity});`,
                });
                return true;
            }
            const listener = this.context.callbacks.compilePlatformCallback(
                callback,
                undefined,
                [],
            );
            const added = signalOptions
                ? signalListener(this.context, call.arguments[2], listener.cpp)
                : undefined;
            this.context.emit({
                kind: "expression",
                code: `${listenerAddition(
                    added?.options.signal,
                    (lease) =>
                        `bbl::pal::window_on_fullscreen_change(${listener.identity}, ` +
                        `${added?.listener ?? listener.cpp}, ${added?.options.once ?? once}${lease})`,
                )};`,
            });
            return true;
        }
        // A Window application's document reports its own visibility.
        const engine =
            (target === "document" && event === "visibilitychange"
                ? documentEngine(this.context, call)
                : undefined) ?? this.context.requireDefaultEngine(call);
        const descriptor = this.platformEventDescriptor(target, event);
        if (!descriptor) return false;
        if (removing) {
            const callbackValue = this.context.compileValue(callback);
            const identity = this.platformEventCallbackIdentity(
                callbackValue,
                callback,
            );
            this.context.emit({
                kind: "expression",
                code: `bbl::off_${descriptor.channel}(${engine}, ${identity});`,
            });
            return true;
        }
        let parameter: { cppType: string; name: string } | undefined;
        let values: Value[] = [];
        let documentHiddenCpp: string | undefined;
        if (descriptor.parameter === "keyboard") {
            const name = this.context.allocateTemporaryCppName("key_event");
            parameter = {
                cppType: "const bbl::PlatformKeyboardEvent&",
                name,
            };
            values = [
                {
                    kind: "platform-keyboard-event",
                    cpp: name,
                    readOnly: true,
                },
            ];
        } else if (descriptor.parameter === "mouse") {
            const name = this.context.allocateTemporaryCppName("mouse_event");
            parameter = {
                cppType: "const bbl::PlatformMouseEvent&",
                name,
            };
            values = [
                {
                    kind: "platform-mouse-event",
                    cpp: name,
                    readOnly: true,
                },
            ];
        } else if (descriptor.parameter === "visibility") {
            const name =
                this.context.allocateTemporaryCppName("document_hidden");
            parameter = { cppType: "bool", name };
            documentHiddenCpp = name;
        }
        const listener = this.context.callbacks.compilePlatformCallback(
            callback,
            parameter,
            values,
            documentHiddenCpp,
        );
        const added = signalOptions
            ? signalListener(this.context, call.arguments[2], listener.cpp)
            : undefined;
        this.context.emit({
            kind: "expression",
            // A leased listener joins its channel's registry directly.
            code: `${listenerAddition(added?.options.signal, (lease) =>
                lease && added
                    ? `${engine}.${descriptor.channel}_callbacks.add(${listener.identity}, ${added.listener}, ${added.options.once}${lease})`
                    : `bbl::on_${descriptor.channel}(` +
                      `${engine}, ${listener.identity}, ${added?.listener ?? listener.cpp}` +
                      `${added ? `, ${added.options.once}` : once ? ", true" : ""})`,
            )};`,
        });
        return true;
    }

    private platformEventDescriptor(
        target: PlatformEventTarget,
        event: string | undefined,
    ): PlatformEventDescriptor | undefined {
        return event === undefined
            ? undefined
            : PLATFORM_EVENT_DESCRIPTORS[target][event];
    }

    public platformEventCallbackIdentity(
        callback: Value,
        node: ts.Node,
    ): string {
        if (callback.kind === "data" && callback.dataType?.kind === "function")
            return `(${callback.cpp}).identity()`;
        if (callback.kind !== "callback") {
            this.context.fail(
                node,
                "Platform event listener is not a callback.",
            );
        }
        if (callback.runtimeCallbackIdentityCpp) {
            this.context.useNativeValue(callback);
            return callback.runtimeCallbackIdentityCpp;
        }
        const identity =
            callback.callbackRecordOwner?.runtimeCallbackIdentityCpp;
        if (identity) {
            this.context.useNativeValue({ kind: "number", cpp: identity });
            return identity;
        }
        const expression = ts.isExpression(node)
            ? this.context.unwrap(node)
            : node;
        if (
            callback.callbackRecordOwner?.repeatedCallbackEvaluation &&
            (ts.isArrowFunction(expression) ||
                ts.isFunctionExpression(expression))
        ) {
            this.context.reachJsData();
            return "bbl::js::next_callback_identity()";
        }
        if (callback.platformCallbackIdentity !== undefined) {
            return `${callback.platformCallbackIdentity}u`;
        }
        if (!callback.callbackDeclaration) {
            this.context.fail(
                node,
                "Platform event listener has no stable callback identity.",
            );
        }
        return `${this.context.callbackIdentity(
            callback.callbackDeclaration,
            callback.callbackRecordOwner,
        )}u`;
    }

    private compileUiCall(
        call: ts.CallExpression,
        callee: NamedMember,
        preparedElement?: Value,
    ): Value | undefined {
        if (!preparedElement && callee.access.questionDotToken) {
            const stored = this.context.probeEmission(() => {
                const value = this.context.dataLowerer.compileDataPath(
                    callee.expression,
                    "read",
                );
                return value?.dataType?.kind === "optional" &&
                    ((value.dataType.inner.kind === "handle" &&
                        value.dataType.inner.handle === "ui-element") ||
                        (value.dataType.inner.kind === "event-target" &&
                            isDocumentReceiver(
                                this.context,
                                callee.expression,
                            )))
                    ? value
                    : undefined;
            });
            const type =
                stored?.dataType ??
                this.context.dataLowerer.dataTypeAt(callee.expression);
            if (
                type?.kind === "optional" &&
                ((type.inner.kind === "handle" &&
                    type.inner.handle === "ui-element") ||
                    (type.inner.kind === "event-target" &&
                        isDocumentReceiver(this.context, callee.expression)))
            ) {
                return this.context.dataLowerer.optionalAccess(
                    stored ?? this.context.compileValue(callee.expression),
                    call,
                    (element) => this.compileUiCall(call, callee, element),
                );
            }
        }
        const style = this.context.unwrap(callee.expression);
        const retainedStyle = ts.isIdentifier(style)
            ? this.context.bindings.lookupOptional(style)
            : undefined;
        const styleMember = namedMember(this.context.checker, style);
        // `getComputedStyle(el).getPropertyValue(name)`, or through a stored result.
        const computed =
            callee.name !== "getPropertyValue"
                ? undefined
                : retainedStyle?.uiComputedStyle
                  ? retainedStyle
                  : ts.isCallExpression(style) &&
                      computedStyleElement(this.context, style)
                    ? this.context.compileValue(style)
                    : undefined;
        if (computed?.kind === "ui-element" && computed.uiComputedStyle) {
            this.context.expectArgumentCount(call, 1, 1);
            // CSSOM matches a custom property's name exactly, any other ASCII-insensitively.
            const written = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            const read = uiComputedStyleRead(
                this.context.requireEngine(computed, call),
                computed.cpp,
                written.startsWith("--") ? written : written.toLowerCase(),
                (text) => this.context.cppString(text),
            );
            if (!read)
                this.context.fail(
                    argumentAt(call, 0),
                    unrepresentedComputedStyle(written, "property"),
                );
            return read;
        }
        if (
            (styleMember?.name === "style" || retainedStyle?.uiStyle) &&
            ["setProperty", "getPropertyValue", "removeProperty"].includes(
                callee.name,
            )
        ) {
            const element = retainedStyle?.uiStyle
                ? retainedStyle
                : styleMember
                  ? this.ui.compileUiElementReceiver(styleMember.expression)
                  : undefined;
            if (element) {
                const setting = callee.name === "setProperty";
                this.context.expectArgumentCount(
                    call,
                    setting ? 2 : 1,
                    setting ? 3 : 1,
                );
                const name = this.ui.uiStylePropertyName(argumentAt(call, 0));
                if (setting) {
                    const priority =
                        call.arguments[2] &&
                        this.context.compileStringLiteral(call.arguments[2]);
                    // CSSOM matches the priority ASCII case-insensitively.
                    const important =
                        priority?.replace(/[A-Z]/g, (letter) =>
                            letter.toLowerCase(),
                        ) === "important";
                    if (priority && !important)
                        this.context.fail(
                            call.arguments[2]!,
                            "Native UI setProperty priority requires an empty string or 'important'.",
                        );
                    this.ui.emitUiStyleProperty(
                        element,
                        name,
                        argumentAt(call, 1),
                        call,
                        undefined,
                        important,
                    );
                    return { kind: "void", cpp: "" };
                }
                if (callee.name === "removeProperty")
                    return this.ui.removeUiStyleProperty(
                        element,
                        name,
                        argumentAt(call, 0),
                    );
                const property = nativeUiStyleProperty(name);
                this.ui.auditUiStylePropertyName(name, argumentAt(call, 0));
                return {
                    kind: "string",
                    cpp: uiGetStylePropertyCpp(
                        this.context.requireEngine(element, call),
                        element.cpp,
                        this.context.cppString(property),
                    ),
                };
            }
        }
        if (this.context.browserErasure.isPrimaryCanvas2DContextCall(call)) {
            if (
                this.context.defaultEngine() &&
                !this.context.hasPresentationHost()
            )
                this.ui.refuseEngineCanvasContext(call);
            this.context.requirePresentationHost(call);
        }
        if (this.context.isNativeHostUiLookup(call)) {
            const engine = this.ui.documentReceiverEngine(
                callee.expression,
                preparedElement,
            );
            // A one-ID-selector query is the same lookup by id.
            const byId = callee.name === "getElementById";
            const id = byId
                ? this.context.evaluator.staticTextValue(argumentAt(call, 0))
                : this.ui.lookupElementId(call);
            if (!byId && id === undefined) {
                return this.compileUiQuery(call, callee.name, engine, "{}");
            }
            this.context.reachFeature("ui:rml", call);
            const tag =
                id !== undefined && !this.context.options.pageStartup?.length
                    ? this.ui.nativeHostUiTags().get(id)
                    : undefined;
            // A chain on the lookup itself asks again: the program may have
            // removed the element since.
            const optionalReceiver =
                ts.isPropertyAccessExpression(call.parent) &&
                call.parent.expression === call &&
                !!call.parent.questionDotToken;
            if (!tag || id === undefined || optionalReceiver)
                return {
                    kind: "data",
                    cpp: uiFindElementByIdCpp(
                        engine,
                        byId
                            ? this.ui.uiStringCpp(
                                  argumentAt(call, 0),
                                  "element id",
                              )
                            : this.context.cppString(id!),
                    ),
                    dataType: {
                        kind: "optional",
                        inner: { kind: "handle", handle: "ui-element" },
                    },
                    engineCpp: engine,
                    ...(id === undefined ? {} : { uiLookupId: id }),
                };
            return {
                kind: "ui-element",
                cpp:
                    `bbl::ui_get_element_by_id(${engine}, ` +
                    `${this.context.cppString(id)})`,
                engineCpp: engine,
                uiHostId: id,
                uiTag: tag,
                truthinessCpp: "true",
                ...this.ui.hostCanvas(id, tag, call),
            };
        }
        // The display hit-tests the page it lays out now. The engine
        // canvas has no element handle, so the answer is a DOM event target.
        if (
            resolvedDomApi(this.context.checker, call) ===
                DOCUMENT_ELEMENT_FROM_POINT &&
            isDocumentReceiver(this.context, callee.expression)
        ) {
            this.context.expectArgumentCount(call, 2, 2);
            const engine = this.ui.documentReceiverEngine(
                callee.expression,
                preparedElement,
            );
            const x = this.context.compileNumber(argumentAt(call, 0), "double");
            const y = this.context.compileNumber(argumentAt(call, 1), "double");
            this.context.reachFeature("ui:rml", call);
            this.context.reachFeature("input:dom", call);
            return {
                kind: "data",
                cpp: `bbl::dom_target_value(${engine}, bbl::ui_element_from_point(${engine}, ${x}, ${y}))`,
                dataType: {
                    kind: "optional",
                    inner: { kind: "event-target" },
                },
                impure: true,
            };
        }
        if (
            callee.name === "createTextNode" &&
            isDocumentReceiver(this.context, callee.expression)
        ) {
            this.context.expectArgumentCount(call, 1, 1);
            const engine = this.ui.documentReceiverEngine(
                callee.expression,
                preparedElement,
            );
            const text = this.ui.uiStringCpp(
                argumentAt(call, 0),
                "Text node data",
            );
            this.context.reachFeature("ui:rml", call);
            const uiStaticId = this.ui.createUiStaticElement("#text");
            this.ui.uiStaticIdsByCreation.set(call, uiStaticId);
            return {
                kind: "ui-element",
                cpp: `bbl::ui_create_text_node(${engine}, ${text})`,
                engineCpp: engine,
                uiTag: "#text",
                uiStaticId,
            };
        }
        if (
            (callee.name === "createElement" ||
                callee.name === "createElementNS") &&
            isDocumentReceiver(this.context, callee.expression)
        ) {
            const engine = this.ui.documentReceiverEngine(
                callee.expression,
                preparedElement,
            );
            const svg = callee.name === "createElementNS";
            this.context.expectArgumentCount(call, svg ? 2 : 1, svg ? 2 : 1);
            if (
                svg &&
                this.context.compileStringLiteral(argumentAt(call, 0)) !==
                    "http://www.w3.org/2000/svg"
            )
                this.context.fail(
                    call,
                    "Native UI createElementNS supports only the SVG namespace.",
                );
            const tag = this.context.compileStringLiteral(
                argumentAt(call, svg ? 1 : 0),
            );
            const normalizedTag = svg ? tag : tag.toLowerCase();
            if (svg && !RETAINED_SVG_TAGS.has(tag))
                this.context.fail(
                    call,
                    `Native SVG element '${tag}' is outside the bounded svg/shape/text/image subset.`,
                );
            const tagRefusal = uiElementTagRefusal(tag, "Native UI element");
            if (tagRefusal) this.context.fail(argumentAt(call, 0), tagRefusal);
            if (!svg && normalizedTag === "video")
                this.ui.requireRetainedVideo(call);
            if (!svg && normalizedTag === "caption")
                this.context.fail(call, CAPTION_ELEMENT_REFUSAL);
            this.context.reachFeature("ui:rml", call);
            if (svg) this.context.reachFeature("ui:inline-svg", call);
            if (svg && tag === "image")
                this.context.reachFeature("ui:svg-image", call);
            const uiStaticId = this.ui.createUiStaticElement(normalizedTag);
            this.ui.uiStaticIdsByCreation.set(call, uiStaticId);
            return {
                kind: "ui-element",
                cpp: uiCreateElementCpp(
                    engine,
                    this.context.cppString(normalizedTag),
                    svg,
                ),
                engineCpp: engine,
                uiTag: normalizedTag,
                uiStaticId,
                ...(normalizedTag === "canvas"
                    ? { uiCanvas: true as const }
                    : {}),
            };
        }
        const namedItem = this.ui.compileFormNamedItem(call);
        if (namedItem) return namedItem;
        const receiverMember = namedMember(
            this.context.checker,
            callee.expression,
        );
        const classListMutation =
            receiverMember?.name === "classList" &&
            (callee.name === "add" ||
                callee.name === "remove" ||
                callee.name === "toggle" ||
                callee.name === "contains");
        const rootAppend =
            (callee.name === "append" || callee.name === "appendChild") &&
            receiverMember?.name === "body" &&
            this.context.libraryGlobal(receiverMember.expression) ===
                "document";
        if (
            rootAppend &&
            callee.name === "append" &&
            call.arguments.length === 0
        )
            return { kind: "void", cpp: "" };
        const element: Value | undefined =
            (classListMutation ? undefined : preparedElement) ??
            (rootAppend
                ? {
                      kind: "ui-element",
                      cpp: "{}",
                      uiRoot: true,
                      engineCpp: this.ui.documentEngine(call),
                  }
                : classListMutation
                  ? undefined
                  : [
                          "getBoundingClientRect",
                          "getScreenCTM",
                          "createSVGPoint",
                          "querySelector",
                          "querySelectorAll",
                          "matches",
                          "closest",
                          "removeChild",
                      ].includes(callee.name) ||
                      isOperandSelection(this.context.unwrap(callee.expression))
                    ? this.ui.compileUiElementReceiver(callee.expression)
                    : this.ui.uiElementValue(callee.expression));
        if (element?.uiTag === "image-bitmap" && callee.name === "close") {
            this.context.expectArgumentCount(call, 0, 0);
            return { kind: "void", cpp: "" };
        }
        if (
            element?.uiCanvas &&
            !element.uiCanvasContext &&
            callee.name === "getContext"
        ) {
            this.context.expectArgumentCount(call, 1, 2);
            const context = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            if (context !== "2d") {
                this.context.fail(
                    argumentAt(call, 0),
                    "Retained native canvas only supports the '2d' context.",
                );
            }
            if (call.arguments.length === 2)
                this.expectCanvasContextHints(argumentAt(call, 1));
            return {
                ...element,
                uiCanvasContext: true,
            };
        }
        if (
            element?.uiCanvas &&
            !element.uiCanvasContext &&
            callee.name === "toDataURL"
        )
            return this.compileCanvasDataUrl(element, call);
        if (element?.uiCanvasContext) {
            const engine = this.context.requireEngine(element, call);
            const number = (index: number): string =>
                this.context.compileNumber(argumentAt(call, index), "double");
            const invocation = (
                name: string,
                minimum: number,
                maximum = minimum,
            ): Value => {
                this.context.expectArgumentCount(call, minimum, maximum);
                return {
                    kind: "void",
                    cpp:
                        `bbl::ui_canvas_${name}(${engine}, ${element.cpp}` +
                        `${call.arguments.length > 0 ? ", " : ""}` +
                        `${call.arguments.map((_argument, index) => number(index)).join(", ")})`,
                };
            };
            switch (callee.name) {
                case "scale":
                    return invocation("scale", 2);
                case "save":
                case "restore":
                    return invocation(callee.name, 0);
                case "translate":
                    return invocation("translate", 2);
                case "rotate":
                    return invocation("rotate", 1);
                case "transform":
                    return invocation("transform", 6);
                case "resetTransform":
                    return invocation("reset_transform", 0);
                case "setTransform":
                    // The DOMMatrix2DInit form is not lowered.
                    return call.arguments.length === 0
                        ? invocation("reset_transform", 0)
                        : invocation("set_transform", 6);
                case "clearRect":
                    return invocation("clear_rect", 4);
                case "fillRect":
                    return invocation("fill_rect", 4);
                case "strokeRect":
                    return invocation("stroke_rect", 4);
                case "beginPath":
                    return invocation("begin_path", 0);
                case "moveTo":
                    return invocation("move_to", 2);
                case "lineTo":
                    return invocation("line_to", 2);
                case "closePath":
                    return invocation("close_path", 0);
                case "arcTo":
                    return invocation("arc_to", 5);
                case "arc":
                    this.context.expectArgumentCount(call, 5, 6);
                    return {
                        kind: "void",
                        cpp:
                            `bbl::ui_canvas_arc(${engine}, ${element.cpp}, ` +
                            `${call.arguments
                                .slice(0, 5)
                                .map((_argument, index) => number(index))
                                .join(", ")}, ` +
                            `${call.arguments[5] ? this.context.compileBoolean(call.arguments[5]) : "false"})`,
                    };
                case "fill":
                    return invocation("fill", 0);
                case "stroke":
                    return invocation("stroke", 0);
                case "getImageData": {
                    this.context.expectArgumentCount(call, 4, 4);
                    const producer = canvasReadbackProducer(this.context, call);
                    if (!producer) {
                        // Read back natively: the canvas's draws rasterized now.
                        const image =
                            this.context.allocateTemporaryCppName("image_data");
                        this.context.emit({
                            kind: "declaration",
                            type: "const auto",
                            name: image,
                            initializer: `bbl::ui_canvas_get_image_data(${engine}, ${element.cpp}, ${number(0)}, ${number(1)}, ${number(2)}, ${number(3)})`,
                        });
                        this.context.reachJsData();
                        return {
                            kind: "record",
                            cpp: "",
                            recordProperties: {
                                data: {
                                    kind: "data",
                                    cpp: `${image}.data`,
                                    dataType: { kind: "u8array" },
                                },
                                width: {
                                    kind: "number",
                                    cpp: `${image}.width`,
                                },
                                height: {
                                    kind: "number",
                                    cpp: `${image}.height`,
                                },
                            },
                        };
                    }
                    const atlas = bakeCanvasReadback(
                        this.context,
                        call,
                        producer,
                    );
                    for (const image of atlas.images) {
                        registerUiImageAsset(
                            this.context,
                            image.source,
                            image.logicalPath,
                        );
                    }
                    const asset = this.context.assetRegistry.registerAsset(
                        `data:application/octet-stream;base64,${Buffer.from(atlas.pixels).toString("base64")}`,
                        "pixels",
                    );
                    this.context.reachJsData();
                    return {
                        kind: "record",
                        cpp: "",
                        recordProperties: {
                            data: {
                                kind: "data",
                                cpp:
                                    `bbl::js::U8Array(bbl::js::ArrayBuffer(` +
                                    `bbl::pal::read_binary_file(${assetPathCpp(asset.output)})))`,
                                dataType: { kind: "u8array" },
                            },
                        },
                    };
                }
                case "putImageData": {
                    this.context.expectArgumentCount(call, 3, 3);
                    const image = imageDataSource(
                        this.context,
                        argumentAt(call, 0),
                        "Retained Canvas2D putImageData",
                    );
                    return {
                        kind: "void",
                        cpp:
                            `bbl::ui_canvas_put_image_data(${engine}, ${element.cpp}, ` +
                            `${image.pixels.cpp}, ` +
                            `${this.context.compileNumber(image.width, "double")}, ` +
                            `${this.context.compileNumber(image.height, "double")}, ` +
                            `${number(1)}, ${number(2)})`,
                    };
                }
                case "drawImage": {
                    this.context.expectArgumentCount(call, 3, 9);
                    const source = this.context.compileValue(
                        argumentAt(call, 0),
                    );
                    if (source.kind !== "ui-element") {
                        this.context.fail(
                            argumentAt(call, 0),
                            "Retained Canvas2D drawImage source must be a retained UI element; " +
                                `received ${source.kind}.`,
                        );
                    }
                    if (source.uiTag === "image-bitmap") {
                        return { kind: "void", cpp: "" };
                    }
                    if (
                        source.uiTag !== undefined &&
                        source.uiTag !== "img" &&
                        source.uiTag !== "canvas"
                    )
                        this.context.fail(
                            argumentAt(call, 0),
                            `Retained Canvas2D drawImage draws an img or canvas source, not <${source.uiTag}>.`,
                        );
                    this.context.expectSameEngine(element, source, call);
                    // drawImage(source, dx, dy), (..., dw, dh) or (source, sx, sy, sw, sh, dx, dy, dw, dh).
                    if (
                        call.arguments.length !== 3 &&
                        call.arguments.length !== 5
                    )
                        this.context.expectArgumentCount(call, 9, 9);
                    return {
                        kind: "void",
                        cpp:
                            `bbl::ui_canvas_draw_image(${engine}, ${element.cpp}, ${source.cpp}, ` +
                            `${call.arguments
                                .slice(1)
                                .map((_argument, index) => number(index + 1))
                                .join(", ")})`,
                    };
                }
                case "fillText":
                    this.context.expectArgumentCount(call, 3, 3);
                    return {
                        kind: "void",
                        cpp:
                            `bbl::ui_canvas_fill_text(${engine}, ${element.cpp}, ` +
                            `${this.ui.uiStringCpp(argumentAt(call, 0), "Canvas2D fillText")}, ` +
                            `${number(1)}, ${number(2)})`,
                    };
            }
        }
        const captured =
            element &&
            compileCanvasCaptureStream(this.context.dataLowerer, call, element);
        if (captured) return captured;
        if (element && callee.name === "decode") {
            if (!this.context.options.workers)
                this.context.fail(
                    call,
                    "Image decoding requires an asynchronous realm.",
                );
            this.context.expectArgumentCount(call, 0, 0);
            if (element.uiTag && element.uiTag !== "img")
                this.context.fail(
                    call,
                    "Image decoding requires an img element.",
                );
            return {
                kind: "promise",
                cpp: `bbl::ui_decode_image(${this.context.requireEngine(element, call)}, ${element.cpp})`,
                promiseType: "bbl::js::PromiseVoid",
                promiseResult: { kind: "void", cpp: "" },
            };
        }
        // A video element without a decoder (docs/fidelity.md): pause() leaves
        // it paused, and load() and play() run its load and resource
        // selection algorithms, whose events and promises the application
        // realm's event loop delivers.
        if (
            element &&
            (callee.name === "play" ||
                callee.name === "pause" ||
                callee.name === "load") &&
            this.ui.declaredUiTag(element, callee.expression) === "video"
        ) {
            this.context.expectArgumentCount(call, 0, 0);
            const engine = this.context.requireEngine(element, call);
            const media = `bbl::ui_video_${callee.name}(${engine}, ${element.cpp})`;
            if (callee.name === "pause") return { kind: "void", cpp: media };
            if (!this.context.options.workers)
                throw new ApplicationRealmRequired();
            if (callee.name === "load") return { kind: "void", cpp: media };
            return {
                kind: "promise",
                cpp: media,
                promiseType: "bbl::js::PromiseVoid",
                promiseResult: { kind: "void", cpp: "" },
                impure: true,
            };
        }
        if (element && callee.name === "focus") {
            this.context.expectArgumentCount(call, 0, 1);
            const visible = this.focusVisibleOption(call.arguments[0]);
            const engine = this.context.requireEngine(element, call);
            const focus = `bbl::ui_focus(${engine}, ${element.cpp}${visible === undefined ? "" : `, ${visible}`})`;
            return {
                kind: "void",
                cpp: whenPresent(element, focus),
            };
        }
        if (
            element &&
            callee.name === "select" &&
            ["input", "textarea"].includes(
                this.ui.declaredUiTag(element, callee.expression) ?? "",
            )
        ) {
            this.context.expectArgumentCount(call, 0, 0);
            const engine = this.context.requireEngine(element, call);
            return {
                kind: "void",
                cpp: whenPresent(
                    element,
                    `bbl::ui_select_text(${engine}, ${element.cpp})`,
                ),
            };
        }
        if (element && callee.name === "blur") {
            this.context.expectArgumentCount(call, 0, 0);
            const engine = this.context.requireEngine(element, call);
            return {
                kind: "void",
                cpp: whenPresent(
                    element,
                    `bbl::ui_blur(${engine}, ${element.cpp})`,
                ),
            };
        }
        if (
            element &&
            (callee.name === "contains" ||
                callee.name === "hasAttribute" ||
                callee.name === "getAttribute")
        ) {
            this.context.expectArgumentCount(call, 1, 1);
            const engine = this.context.requireEngine(element, call);
            const method = callee.name;
            const result =
                method === "contains"
                    ? this.uiContainsCpp(element, engine, argumentAt(call, 0))
                    : method === "hasAttribute"
                      ? `bbl::ui_has_attribute(${engine}, ${element.cpp}, ${this.context.cppString(this.ui.uiAttributeName(argumentAt(call, 0)))})`
                      : `bbl::ui_dataset_value(${engine}, ${element.cpp}, ${this.context.cppString(this.ui.uiAttributeName(argumentAt(call, 0)))})`;
            if (method === "getAttribute") {
                if (ts.isOptionalChain(call))
                    this.context.fail(
                        call,
                        "An optional getAttribute call would mix an absent receiver's undefined with a missing attribute's null.",
                    );
                this.context.reachJsData();
                return {
                    kind: "data",
                    cpp: result,
                    dataType: { kind: "optional", inner: { kind: "string" } },
                    freshData: true,
                };
            }
            return this.elementBoolean(presenceFlagCpp(element), call, result);
        }
        if (element && callee.name === "getAttributeNames") {
            this.context.expectArgumentCount(call, 0, 0);
            if (ts.isOptionalChain(call))
                this.context.fail(
                    call,
                    "An optional getAttributeNames call on an absent element is not lowered.",
                );
            this.context.reachJsData();
            return {
                kind: "data",
                cpp: `bbl::ui_attribute_names(${this.context.requireEngine(element, call)}, ${element.cpp})`,
                dataType: { kind: "vector", element: { kind: "string" } },
                freshData: true,
            };
        }
        if (element && callee.name === "click") {
            this.context.expectArgumentCount(call, 0, 0);
            if (element.uiTag === "input") {
                if (!element.uiFileInput) {
                    this.context.fail(
                        call,
                        "Programmatic <input>.click() requires the static type 'file'.",
                    );
                }
                this.context.reachFeature("browser:file", call);
            } else if (element.uiTag === "a" && !element.uiLinkHref) {
                // A link's activation is the navigation its href write installed.
                this.context.reachFeature("browser:file", call);
            }
            const engine = this.context.requireEngine(element, call);
            return {
                kind: "void",
                cpp: `bbl::ui_click(${engine}, ${element.cpp})`,
            };
        }
        if (
            element &&
            [
                "querySelector",
                "querySelectorAll",
                "matches",
                "closest",
            ].includes(callee.name) &&
            !(
                callee.name.startsWith("querySelector") &&
                element.uiStaticId !== undefined &&
                this.ui.uiStaticDescendants(element.uiStaticId).markup.length >
                    0
            )
        ) {
            return this.compileUiQuery(
                call,
                callee.name,
                this.context.requireEngine(element, call),
                element.cpp,
                presenceFlagCpp(element),
                element,
            );
        }
        if (element && callee.name === "querySelector") {
            this.context.expectArgumentCount(call, 1, 1);
            const selector = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            if (element.uiStaticId === undefined) {
                this.context.fail(
                    call,
                    "Retained UI querySelector requires a statically-known retained root.",
                );
            }
            const id = uiSelectorId(selector);
            const query = selector.match(/^\.([A-Za-z_][A-Za-z0-9_-]*)$/)
                ? {
                      kind: "class" as const,
                      name: selector.slice(1),
                      value: "",
                  }
                : id !== undefined
                  ? {
                        kind: "attribute" as const,
                        name: "id",
                        value: id,
                    }
                  : (() => {
                        const matched = selector.match(
                            /^\[([A-Za-z_:][A-Za-z0-9_:.-]*)=["']([^"']*)["']\]$/,
                        );
                        return matched
                            ? {
                                  kind: "attribute" as const,
                                  name: matched[1]!.toLowerCase(),
                                  value: matched[2]!,
                              }
                            : selector.match(/^[A-Za-z][A-Za-z0-9-]*$/)
                              ? {
                                    kind: "tag" as const,
                                    name: selector.toLowerCase(),
                                    value: "",
                                }
                              : undefined;
                    })();
            if (!query) {
                this.context.fail(
                    argumentAt(call, 0),
                    `Retained UI querySelector selector '${selector}' is not lowered.`,
                );
            }
            const descendants = this.ui.uiStaticDescendants(element.uiStaticId);
            if (descendants.elements.size > 0)
                this.context.fail(
                    call,
                    "Retained UI markup queries require innerHTML owned directly by the queried root.",
                );
            const match = descendants.markup.find((node) =>
                query.kind === "class"
                    ? node.classes.has(query.name)
                    : query.kind === "tag"
                      ? node.tag === query.name
                      : node.attributes.get(query.name) === query.value,
            );
            if (!descendants.complete || !match) {
                this.context.fail(
                    call,
                    `Retained UI querySelector('${selector}') requires a matching node in a complete static innerHTML subtree.`,
                );
            }
            const engine = this.context.requireEngine(element, call);
            if (descendants.markupAlternatives) {
                this.context.reachJsData();
                return {
                    kind: "data",
                    engineCpp: engine,
                    cpp: `bbl::ui_query_markup_first(${engine}, ${element.cpp}, {${descendants.markup.map((node) => `{${node.id}u, ${this.context.cppString(node.tag)}}`).join(", ")}}, {bbl::UiSelectorTestKind::${query.kind === "class" ? "Class" : query.kind === "tag" ? "Tag" : "Equals"}, ${this.context.cppString(query.name)}, ${this.context.cppString(query.value)}})`,
                    dataType: {
                        kind: "optional",
                        inner: { kind: "handle", handle: "ui-element" },
                    },
                };
            }
            return {
                kind: "ui-element",
                cpp:
                    `bbl::ui_query_markup(${engine}, ${element.cpp}, ` +
                    `${match.id}u, ${this.context.cppString(match.tag)})`,
                engineCpp: engine,
                uiTag: match.tag,
                truthinessCpp: "true",
            };
        }
        if (element && callee.name === "querySelectorAll") {
            this.context.expectArgumentCount(call, 1, 1);
            const selector = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            const matched = selector.match(/^\.([A-Za-z_][A-Za-z0-9_-]*)$/);
            if (!matched) {
                this.context.fail(
                    argumentAt(call, 0),
                    `Retained UI querySelectorAll selector '${selector}' is not lowered; only a static '.class' scoped query is supported.`,
                );
            }
            if (element.uiStaticId !== undefined) {
                const descendants = this.ui.uiStaticDescendants(
                    element.uiStaticId,
                );
                if (
                    descendants.markup.length > 0 &&
                    descendants.elements.size > 0
                )
                    this.context.fail(
                        call,
                        "Retained UI markup queries require innerHTML owned directly by the queried root.",
                    );
                const markupMatches = descendants.markup.filter((node) =>
                    node.classes.has(matched[1]!),
                );
                if (markupMatches.length > 0) {
                    if (!descendants.complete) {
                        this.context.fail(
                            call,
                            "Retained UI markup query requires a complete static innerHTML subtree.",
                        );
                    }
                    const engine = this.context.requireEngine(element, call);
                    this.context.reachJsData();
                    return {
                        kind: "data",
                        cpp: descendants.markupAlternatives
                            ? `bbl::ui_query_markup_all(${engine}, ${element.cpp}, {${descendants.markup.map((node) => `{${node.id}u, ${this.context.cppString(node.tag)}}`).join(", ")}}, {bbl::UiSelectorTestKind::Class, ${this.context.cppString(matched[1]!)}, ""})`
                            : "bbl::js::Array<bbl::UiElementHandle>{" +
                              markupMatches
                                  .map(
                                      (node) =>
                                          `bbl::ui_query_markup(${engine}, ${element.cpp}, ` +
                                          `${node.id}u, ${this.context.cppString(node.tag)})`,
                                  )
                                  .join(", ") +
                              "}",
                        dataType: {
                            kind: "vector",
                            element: {
                                kind: "handle",
                                handle: "ui-element",
                            },
                        },
                    };
                }
            }
            this.ui.uiPendingClassQueries.push({
                root: element,
                className: matched[1]!,
                site: call,
            });
            const engine = this.context.requireEngine(element, call);
            this.context.reachJsData();
            return {
                kind: "data",
                cpp: whenPresent(
                    element,
                    `bbl::ui_query_class(${engine}, ${element.cpp}, ` +
                        `${this.context.cppString(matched[1]!)})`,
                    "bbl::js::Array<bbl::UiElementHandle>{}",
                ),
                dataType: {
                    kind: "vector",
                    element: {
                        kind: "handle",
                        handle: "ui-element",
                    },
                },
            };
        }
        if (element && callee.name === "toggleAttribute") {
            this.context.expectArgumentCount(call, 1, 2);
            const receiver = pinDetached(
                this.context,
                element,
                "attribute_receiver",
                callee.expression,
            );
            const name = this.context.compileStringLiteral(argumentAt(call, 0));
            const force = call.arguments[1]
                ? this.context.compileBoolean(call.arguments[1])
                : "std::nullopt";
            if (["class", "id"].includes(name.toLowerCase()))
                this.ui.recordUiStaticAttribute(
                    receiver,
                    name.toLowerCase(),
                    call,
                );
            return {
                kind: "boolean",
                cpp: `bbl::ui_toggle_attribute(${this.context.requireEngine(receiver, call)}, ${receiver.cpp}, ${this.context.cppString(name)}, ${force})`,
                dataType: { kind: "boolean" },
                impure: true,
            };
        }
        if (element && callee.name === "removeAttribute") {
            this.context.expectArgumentCount(call, 1, 1);
            const sourceName = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            const name = sourceName.toLowerCase();
            const engine = this.context.requireEngine(element, call);
            if (name === "class" || name === "id")
                this.ui.recordUiStaticAttribute(
                    element,
                    name,
                    argumentAt(call, 0),
                    "",
                );
            return {
                kind: "void",
                cpp: `bbl::ui_remove_attribute(${engine}, ${element.cpp}, ${this.context.cppString(sourceName)})`,
            };
        }
        if (element && callee.name === "setAttribute") {
            this.context.expectArgumentCount(call, 2, 2);
            const sourceName = this.context.compileStringLiteral(
                argumentAt(call, 0),
            );
            const name = sourceName.toLowerCase();
            const engine = this.context.requireEngine(element, call);
            const browserFile = this.ui.compileUiBrowserFileAttribute(
                element,
                engine,
                name,
                { site: argumentAt(call, 1) },
                call,
                "attribute",
                callee.expression,
            );
            if (browserFile) {
                return {
                    kind: "void",
                    cpp: browserFile,
                };
            }
            const staticValue = this.ui.tryUiStaticString(argumentAt(call, 1));
            if (
                ((element.uiTag === "img" && name === "src") ||
                    (element.uiTag === "video" && name === "poster") ||
                    (element.uiTag === "image" && name === "href")) &&
                staticValue !== undefined
            )
                this.context.assetRegistry.registerImageSource(staticValue);
            const value =
                staticValue !== undefined
                    ? this.context.cppString(
                          this.ui.styles.lowerUiAttributeLiteral(
                              name,
                              staticValue,
                              argumentAt(call, 1),
                          ),
                      )
                    : this.ui.uiStringCpp(
                          argumentAt(call, 1),
                          "UI setAttribute value",
                      );
            if (name === "class" || name === "id") {
                this.ui.recordUiStaticAttribute(
                    element,
                    name,
                    argumentAt(call, 1),
                );
            }
            return {
                kind: "void",
                cpp: uiSetAttributeCpp(
                    engine,
                    element.cpp,
                    this.context.cppString(sourceName),
                    value,
                ),
            };
        }
        if (element && callee.name === "insertBefore") {
            this.context.expectArgumentCount(call, 2, 2);
            const receiver = pinDetached(
                this.context,
                element,
                "insert_receiver",
                callee.expression,
            );
            const child = pinDetached(
                this.context,
                this.context.compileValue(argumentAt(call, 0)),
                "insert_child",
                argumentAt(call, 0),
            );
            this.context.expectKind(child, "ui-element", argumentAt(call, 0));
            const reference = pinDetached(
                this.context,
                this.context.compileValue(argumentAt(call, 1)),
                "insert_reference",
                argumentAt(call, 1),
            );
            const engine = this.context.requireEngine(receiver, call);
            this.context.expectSameEngine(receiver, child, call);
            const optional =
                reference.dataType?.kind === "optional" &&
                reference.dataType.inner.kind === "handle" &&
                reference.dataType.inner.handle === "ui-element";
            if (reference.kind !== "json-null") {
                if (!optional)
                    this.context.expectKind(
                        reference,
                        "ui-element",
                        argumentAt(call, 1),
                    );
                this.context.expectSameEngine(receiver, reference, call);
            }
            this.ui.recordUiStaticAppend(receiver, child, false);
            return {
                ...child,
                cpp: `bbl::ui_insert_child(${engine}, ${receiver.cpp}, ${child.cpp}, ${reference.kind === "json-null" ? "bbl::UiElementHandle{}" : optional ? `${reference.cpp}.value_or(bbl::UiElementHandle{})` : reference.cpp})`,
            };
        }
        if (
            element &&
            (callee.name === "replaceWith" ||
                callee.name === "before" ||
                callee.name === "after")
        ) {
            const method = callee.name;
            const node = pinDetached(
                this.context,
                element,
                "replace_node",
                callee.expression,
            );
            const nodes = call.arguments.map((argument) => {
                if (ts.isSpreadElement(argument))
                    return this.context.fail(
                        argument,
                        `${method} requires individual element arguments; spread lists are not represented.`,
                    );
                const value = this.context.compileValue(argument);
                if (isStringValue(value))
                    this.context.fail(
                        argument,
                        `${method} text arguments are not represented; pass elements.`,
                    );
                this.context.expectKind(value, "ui-element", argument);
                return pinDetached(
                    this.context,
                    value,
                    "replace_argument",
                    argument,
                );
            });
            const engine = this.context.requireEngine(node, call);
            for (const value of nodes) {
                this.context.expectSameEngine(node, value, call);
                this.ui.recordUiStaticSiblingInsertion(node, value);
            }
            const list = `{${nodes.map((value) => value.cpp).join(", ")}}`;
            if (method !== "replaceWith")
                return {
                    kind: "void",
                    cpp: `bbl::ui_insert_siblings(${engine}, ${node.cpp}, ${list}, ${method === "after"})`,
                };
            if (!nodes.some((value) => value.uiStaticId === node.uiStaticId))
                this.ui.recordUiStaticRemoval(node);
            return {
                kind: "void",
                cpp: `bbl::ui_replace_with(${engine}, ${node.cpp}, ${list})`,
            };
        }
        if (element && callee.name === "insertAdjacentElement") {
            this.context.expectArgumentCount(call, 2, 2);
            const target = pinDetached(
                this.context,
                element,
                "adjacent_target",
                callee.expression,
            );
            const where = this.ui.tryUiStaticString(argumentAt(call, 0));
            if (where === undefined)
                this.context.fail(
                    argumentAt(call, 0),
                    "insertAdjacentElement requires a literal position.",
                );
            const inserted = pinDetached(
                this.context,
                this.context.compileValue(argumentAt(call, 1)),
                "adjacent_element",
                argumentAt(call, 1),
            );
            this.context.expectKind(
                inserted,
                "ui-element",
                argumentAt(call, 1),
            );
            this.context.expectSameEngine(target, inserted, call);
            const engine = this.context.requireEngine(target, call);
            const position = where.toLowerCase();
            if (position === "afterbegin" || position === "beforeend")
                this.ui.recordUiStaticAppend(
                    target,
                    inserted,
                    position === "beforeend",
                );
            else if (position === "beforebegin" || position === "afterend")
                this.ui.recordUiStaticSiblingInsertion(target, inserted);
            return {
                kind: "data",
                cpp: `bbl::ui_insert_adjacent_element(${engine}, ${target.cpp}, ${this.context.cppString(where)}, ${inserted.cpp})`,
                dataType: {
                    kind: "optional",
                    inner: { kind: "handle", handle: "ui-element" },
                },
                engineCpp: engine,
                impure: true,
            };
        }
        if (element && callee.name === "scrollIntoView") {
            this.context.expectArgumentCount(call, 0, 1);
            return this.compileScrollIntoView(call, callee, element);
        }
        if (element && callee.name === "appendChild") {
            this.context.expectArgumentCount(call, 1, 1);
            const child = this.context.compileValue(argumentAt(call, 0));
            this.context.expectKind(child, "ui-element", argumentAt(call, 0));
            if (!element.uiRoot) {
                this.context.expectSameEngine(element, child, call);
            }
            const engine = this.context.requireEngine(
                element.uiRoot ? child : element,
                call,
            );
            if (element.uiRoot) {
                this.ui.recordUiStaticRootAppend(child);
            } else {
                this.ui.recordUiStaticAppend(element, child);
            }
            return {
                ...child,
                cpp: element.uiRoot
                    ? `bbl::ui_append_to_root(${engine}, ${child.cpp})`
                    : uiAppendChildCpp(engine, element.cpp, child.cpp),
                engineCpp: engine,
            };
        }
        const insertion = callee.name;
        if (
            element &&
            (insertion === "append" ||
                insertion === "prepend" ||
                (insertion === "replaceChildren" && call.arguments.length > 0))
        ) {
            if (insertion !== "append" && element.uiRoot)
                this.context.fail(
                    call,
                    `Retained document roots do not support ${insertion}().`,
                );
            // Even named handles need a snapshot: later arguments may rebind
            // the receiver or an earlier argument before insertion begins.
            const snapshot = (
                value: Value,
                label: string,
                node: ts.Expression,
            ): Value => {
                const { nativeBinding, ...expression } = value;
                return this.context.bindings.pinValueToTemporary(
                    expression,
                    label,
                    node,
                );
            };
            const replace = callee.name === "replaceChildren";
            const receiver = element.uiRoot
                ? element
                : snapshot(element, "append_receiver", callee.expression);
            const children = call.arguments.map((argument) => {
                if (ts.isSpreadElement(argument)) {
                    if (insertion === "prepend")
                        this.context.fail(
                            argument,
                            "Prepend requires individual nodes or text; spread lists are supported by append and replaceChildren.",
                        );
                    return this.uiElementSpread(argument);
                }
                const child = this.context.compileValue(argument);
                if (!isStringValue(child))
                    this.context.expectKind(child, "ui-element", argument);
                return snapshot(child, "append_argument", argument);
            });
            if (children.length === 0) {
                return { kind: "void", cpp: "" };
            }
            const engine = receiver.uiRoot
                ? this.ui.documentEngine(call)
                : this.context.requireEngine(receiver, call);
            // Prepended nodes go before the child that was first.
            const reference =
                insertion === "prepend"
                    ? this.context.allocateTemporaryCppName("prepend_reference")
                    : undefined;
            if (reference)
                this.context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: reference,
                    initializer: `bbl::ui_first_child_node(${engine}, ${receiver.cpp}, {${children
                        .flatMap((child) =>
                            "spread" in child || isStringValue(child)
                                ? []
                                : [child.cpp],
                        )
                        .join(", ")}})`,
                });
            const insert = (value: Value): string => {
                const text = isStringValue(value);
                const child: Value = text
                    ? {
                          kind: "ui-element",
                          cpp: "",
                          engineCpp: engine,
                          uiTag: "#text",
                          uiStaticId: this.ui.createUiStaticElement("#text"),
                      }
                    : value;
                if (receiver.uiRoot) {
                    this.context.expectSameEngine(
                        { kind: "engine", cpp: engine, engineCpp: engine },
                        child,
                        call,
                    );
                    this.ui.recordUiStaticRootAppend(child);
                    if (text) return uiAppendTextCpp(engine, "{}", value.cpp);
                    return `bbl::ui_append_to_root(${engine}, ${child.cpp})`;
                }
                this.context.expectSameEngine(receiver, child, call);
                this.ui.recordUiStaticAppend(receiver, child, !reference);
                if (reference)
                    return text
                        ? `bbl::ui_insert_text(${engine}, ${receiver.cpp}, ${value.cpp}, ${reference})`
                        : `bbl::ui_insert_child(${engine}, ${receiver.cpp}, ${child.cpp}, ${reference})`;
                if (text)
                    return uiAppendTextCpp(engine, receiver.cpp, value.cpp);
                return uiAppendChildCpp(engine, receiver.cpp, child.cpp);
            };
            const operations: string[] = [];
            if (replace) {
                this.ui.recordUiStaticReplaceChildren(receiver);
                operations.push(
                    `bbl::ui_replace_children(${engine}, ${receiver.cpp})`,
                );
            }
            for (const value of children) {
                if (!("spread" in value)) {
                    operations.push(insert(value));
                    continue;
                }
                // The static model cannot name a spread's elements.
                this.ui.recordUiStaticAppend(receiver, {
                    kind: "ui-element",
                    cpp: "",
                });
                const child = this.context.allocateTemporaryCppName(
                    "append_spread_child",
                );
                // An element the array stores with its engine appends its handle.
                const node = this.context.dataLowerer.leafValue(
                    child,
                    value.element,
                ).cpp;
                const append = receiver.uiRoot
                    ? `bbl::ui_append_to_root(${engine}, ${node})`
                    : uiAppendChildCpp(engine, receiver.cpp, node);
                operations.push(
                    `[&] { for (const auto& ${child} : ${value.spread}) static_cast<void>(${append}); }()`,
                );
            }
            return { kind: "void", cpp: operations.join(", ") };
        }
        if (element && callee.name === "replaceChildren") {
            this.context.expectArgumentCount(call, 0, 0);
            const engine = this.context.requireEngine(element, call);
            this.ui.recordUiStaticReplaceChildren(element);
            return {
                kind: "void",
                cpp: `bbl::ui_replace_children(${engine}, ${element.cpp})`,
            };
        }
        if (element && callee.name === "removeChild") {
            this.context.expectArgumentCount(call, 1, 1);
            const engine = this.context.requireEngine(element, call);
            const child = this.context.compileValue(argumentAt(call, 0));
            this.context.expectKind(child, "ui-element", argumentAt(call, 0));
            this.ui.recordUiStaticRemoval(child);
            return {
                ...child,
                cpp: uiRemoveChildCpp(engine, element.cpp, child.cpp),
                impure: true,
            };
        }
        if (element && callee.name === "remove") {
            this.context.expectArgumentCount(call, 0, 0);
            const engine = this.context.requireEngine(element, call);
            this.ui.recordUiStaticRemoval(element);
            return {
                kind: "void",
                cpp: whenPresent(element, uiRemoveCpp(engine, element.cpp)),
            };
        }
        if (element && callee.name === "cloneNode") {
            this.context.expectArgumentCount(call, 0, 1);
            const engine = this.context.requireEngine(element, call);
            const deep = call.arguments[0]
                ? this.context.compileBoolean(call.arguments[0])
                : "false";
            // A detached copy no static element describes: the parent it
            // joins holds children of unknown shape.
            return {
                kind: "ui-element",
                cpp: `bbl::ui_clone_node(${engine}, ${element.cpp}, ${deep})`,
                engineCpp: engine,
                ...(element.uiTag ? { uiTag: element.uiTag } : {}),
                impure: true,
            };
        }
        if (element && callee.name === "getBoundingClientRect") {
            this.context.expectArgumentCount(call, 0, 0);
            const engine = this.context.requireEngine(element, call);
            // Measured at the call, whenever its getters are read.
            const rect = this.context.allocateTemporaryCppName("ui_rect");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name: rect,
                initializer: domRectSnapshotCpp(engine, element.cpp),
            });
            const type = { kind: "dom-rect" } as const;
            return {
                ...this.context.dataLowerer.leafValue(rect, type),
                nativeCaptures: [
                    this.context.registerNativeBinding(
                        rect,
                        false,
                        false,
                        `const ${this.context.dataTypes.cppType(type)}`,
                    ),
                ],
            };
        }
        if (element && callee.name === "getScreenCTM") {
            this.context.expectArgumentCount(call, 0, 0);
            return domScreenCtm(
                this.context.dataLowerer,
                this.context.requireEngine(element, call),
                element.cpp,
            );
        }
        if (element && callee.name === "createSVGPoint") {
            this.context.expectArgumentCount(call, 0, 0);
            return domPointOrigin(this.context.dataLowerer);
        }
        if (element && callee.name === "animate") {
            this.context.expectArgumentCount(call, 2, 2);
            // Web Animations remains outside this retained UI slice. The
            // state mutation around it (text/style/removal) is preserved.
            return { kind: "void", cpp: "" };
        }
        if (element && callee.name === "removeEventListener") {
            this.context.fail(
                call,
                "Removal of this retained UI event family is not represented.",
            );
        }
        if (classListMutation && receiverMember) {
            const classOwner = receiverMember.expression;
            let classElement =
                preparedElement ?? this.ui.compileUiElementReceiver(classOwner);
            if (classElement) {
                if (!preparedElement && ts.isOptionalChain(call))
                    return this.context.dataLowerer.optionalAccess(
                        classElement,
                        call,
                        (element) => this.compileUiCall(call, callee, element),
                    );
                classElement = pinDetached(
                    this.context,
                    classElement,
                    "class_receiver",
                    classOwner,
                );
                const method = callee.name;
                // `add` and `remove` take any number of tokens, in order.
                const tokens = method === "add" || method === "remove";
                this.context.expectArgumentCount(
                    call,
                    1,
                    method === "toggle"
                        ? 2
                        : tokens
                          ? Math.max(1, call.arguments.length)
                          : 1,
                );
                // A token is static text, or a string read now, in
                // argument order, for the PAL to validate.
                const names = (
                    tokens ? call.arguments : [argumentAt(call, 0)]
                ).map((argument) => {
                    const token = this.context.probeEmission(
                        () => this.context.compileValue(argument),
                        (value) => value.staticString !== undefined,
                    )?.staticString;
                    if (token === undefined) {
                        const name =
                            this.context.allocateTemporaryCppName("class_name");
                        this.context.emit({
                            kind: "declaration",
                            type: "const std::string",
                            name,
                            initializer: this.ui.uiStringCpp(
                                argument,
                                "UI classList",
                            ),
                        });
                        return { argument, cpp: name };
                    }
                    const refusal = uiClassNameRefusal(token);
                    if (refusal) this.context.fail(argument, refusal);
                    return {
                        argument,
                        token,
                        cpp: this.context.cppString(token),
                    };
                });
                const name = names[0]!;
                if (method === "contains") {
                    const engine = this.context.requireEngine(
                        classElement,
                        call,
                    );
                    return this.elementBoolean(
                        presenceFlagCpp(classElement),
                        call,
                        `bbl::ui_has_class(${engine}, ${classElement.cpp}, ${name.cpp})`,
                    );
                }
                // An unforced toggle flips the class and returns its presence.
                const forced =
                    method !== "toggle" || call.arguments.length === 2;
                const enabled =
                    method === "toggle"
                        ? forced
                            ? this.ui.uiBooleanCpp(
                                  argumentAt(call, 1),
                                  "UI classList.toggle",
                              )
                            : ""
                        : method === "add"
                          ? "true"
                          : "false";
                for (const { argument, token } of names) {
                    if (token !== undefined)
                        this.ui.recordUiStaticClass(
                            classElement,
                            token,
                            method,
                            enabled,
                        );
                    else this.ui.recordUiRuntimeClass(classElement, argument);
                }
                const engine = this.context.requireEngine(classElement, call);
                const elementCpp = classElement.cpp;
                const toggles = names.map((token) =>
                    uiClassCpp(
                        engine,
                        elementCpp,
                        token.cpp,
                        method === "toggle",
                        enabled,
                    ),
                );
                return forced
                    ? {
                          kind: "void",
                          cpp: whenPresent(
                              classElement,
                              toggles.length === 1
                                  ? toggles[0]!
                                  : `(${toggles.join(", ")})`,
                          ),
                      }
                    : this.elementBoolean(
                          presenceFlagCpp(classElement),
                          call,
                          uiClassCpp(engine, elementCpp, name.cpp, true),
                      );
            }
        }
        return undefined;
    }

    /** A boolean element result; through `?.`, an absent element yields undefined. */
    private elementBoolean(
        found: string | undefined,
        call: ts.CallExpression,
        cpp: string,
    ): Value {
        if (!found || !ts.isOptionalChain(call))
            return { kind: "boolean", cpp, impure: true };
        const dataType = {
            kind: "optional",
            inner: { kind: "boolean" },
        } as const;
        const cppType = this.context.dataTypes.cppType(dataType);
        return {
            kind: "data",
            cpp: `(${found} ? ${cppType}{${cpp}} : ${cppType}{})`,
            dataType,
        };
    }

    /** `element.contains(node)` for a retained element, an event target or null. */
    private uiContainsCpp(
        element: Value,
        engine: string,
        argument: ts.Expression,
    ): string {
        const other = this.context.compileValue(argument);
        if (other.kind === "json-null") {
            this.context.emitDiscardedValue(other);
            return "false";
        }
        if (other.kind === "ui-element") {
            this.context.expectSameEngine(element, other, argument);
            const contained = `bbl::ui_contains(${engine}, ${element.cpp}, ${other.cpp})`;
            const found = presenceFlagCpp(other);
            return found ? `(${found} && ${contained})` : contained;
        }
        const type = other.kind === "data" ? other.dataType : undefined;
        const inner = type?.kind === "optional" ? type.inner : type;
        if (inner?.kind === "event-target") {
            this.context.reachFeature("input:dom", argument);
            return `bbl::dom_target_within(${engine}, ${element.cpp}, ${other.cpp})`;
        }
        if (inner?.kind === "handle" && inner.handle === "ui-element") {
            const node = this.context.bindings.pinValueToTemporary(
                other,
                "contained_node",
                argument,
            );
            return type?.kind === "optional"
                ? `(${node.cpp}.has_value() && bbl::ui_contains(${engine}, ${element.cpp}, *${node.cpp}))`
                : `bbl::ui_contains(${engine}, ${element.cpp}, ${node.cpp})`;
        }
        return this.context.fail(
            argument,
            "Node.contains requires a retained element, an event target or null.",
        );
    }

    private compileUiQuery(
        call: ts.CallExpression,
        method: string,
        engine: string,
        root: string,
        found?: string,
        receiver?: Value,
    ): Value {
        this.context.expectArgumentCount(call, 1, 1);
        const argument = argumentAt(call, 0);
        const selector = classifyUiQuerySelector(
            this.context,
            this.ui,
            argument,
            call,
        );
        if (selector.kind !== "literal" && receiver) {
            // The selector's runtime text is evaluated after its receiver,
            // and only when an optional chain finds one.
            if (found && ts.isOptionalChain(call))
                return (
                    this.context.dataLowerer.optionalAccess(
                        receiver,
                        call,
                        (present) =>
                            this.compileUiQuery(
                                call,
                                method,
                                engine,
                                present.cpp,
                                undefined,
                                present,
                            ),
                    ) ??
                    this.context.fail(
                        call,
                        "A retained DOM query through an optional chain requires an element receiver.",
                    )
                );
            root = pinDetached(
                this.context,
                receiver,
                "query_root",
                namedMember(this.context.checker, call.expression)?.expression,
            ).cpp;
        }
        const terms = uiQuerySelectorCpp(
            this.context,
            this.ui,
            selector,
            argument,
        );
        this.context.reachFeature("ui:rml", call);
        this.context.reachJsData();
        if (method === "matches")
            return this.elementBoolean(
                found,
                call,
                uiMatchesElementCpp(engine, root, terms),
            );
        if (method === "querySelectorAll") {
            const query = uiQueryElementsCpp(engine, root, terms);
            const array = {
                kind: "vector",
                element: { kind: "handle", handle: "ui-element" },
            } as const;
            const dataType = found
                ? { kind: "optional" as const, inner: array }
                : array;
            const cppType = this.context.dataTypes.cppType(dataType);
            return {
                kind: "data",
                cpp: found
                    ? `(${found} ? ${cppType}{${query}} : ${cppType}{std::nullopt})`
                    : query,
                dataType,
                engineCpp: engine,
            };
        }
        const query = uiQueryElementCpp(
            engine,
            root,
            terms,
            method === "closest",
        );
        return {
            kind: "data",
            cpp: found
                ? `(${found} ? ${query} : bbl::js::Nullable<bbl::UiElementHandle>{})`
                : query,
            dataType: {
                kind: "optional",
                inner: { kind: "handle", handle: "ui-element" },
            },
            engineCpp: engine,
        };
    }
}
