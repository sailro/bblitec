/**
 * The library and platform operations IR calls by qualified name
 * (`IrCallee` of kind `intrinsic`), each with its C++ spelling over the
 * `bbl::ir` runtime: the one table emission reads. A name absent here is
 * refused at its call.
 */
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import {
    jsConcat,
    jsNumberToString,
    jsTypedArraySet,
} from "../compiler/js-cpp-spelling.js";
import {
    generationValue,
    type GenerationValue,
    possibleValues,
    recordMember,
    UNKNOWN_AT_GENERATION,
    unview,
} from "./engine.js";
import {
    DISPATCH_CUSTOM_EVENTS,
    FORM_NAMED_ITEM,
    GLOBAL_DEFINE_PROPERTY,
    WINDOW_HOOK,
} from "./synthetic-intrinsics.js";
import type { IrArgument, IrExpression, IrFunction } from "./model.js";
import {
    defineHostAccessor,
    globalDefinitionRefusal,
} from "../compiler/host-globals.js";
import {
    svgCreationFeatures,
    svgCreationRefusal,
} from "../compiler/ui-authored-markup.js";
import {
    TYPED_ARRAY_KINDS,
    typedArrayClassElementCpp,
} from "../compiler/data-types/typed-arrays.js";
import { walkFunction } from "./walk.js";
import { BUILTIN_ACCESSOR_KEYS } from "../compiler/shared-tables.js";
import {
    STORAGE_METHODS,
    storageValue,
    WEB_STORAGE_AREAS,
} from "../compiler/web-storage.js";
import {
    eventParameterUse,
    eventRecordCpp,
    isRecordEventFamily,
    passedEventUse,
    recordEventCpp,
    type EventParameterUse,
    type EventProgram,
} from "./event-records.js";
import {
    createMutationObserverCpp,
    MUTATION_OBSERVER_REFUSALS,
    mutationDisconnectCpp,
    mutationObservation,
    mutationObserveCpp,
} from "../mutation-observer-shapes.js";
import {
    EPOCH_MILLISECONDS_CPP,
    PERFORMANCE_MILLISECONDS_CPP,
    PERFORMANCE_TIME_ORIGIN_CPP,
} from "../compiler/clocks.js";
import { CANCELS, SCHEDULERS } from "../compiler/schedulers.js";
import {
    documentVisibilityCpp,
    windowLocationStoreCpp,
} from "../compiler/window-events.js";
import {
    DATE_FIELD_METHODS,
    dateFieldMethod,
    dateFieldMethodCpp,
    dateUtcArgumentsCpp,
} from "../compiler/dates.js";
import type { Feature } from "../compiler/types.js";
import {
    CAPTION_ELEMENT_REFUSAL,
    POINTER_CAPTURE_OPERATIONS,
} from "../compiler/dom-lowerings.js";
import {
    DOM_EVENT_METHODS,
    domListenerEventCpp,
    domListenerFamily,
    domListenerOffCpp,
    domListenerFeature,
    domListenerOnCpp,
    isCustomDomEventName,
    type DomListenerFamily,
    windowListenerFamily,
} from "../compiler/dom-listeners.js";
import {
    UI_PROJECTED_ATTRIBUTES,
    uiAppendChildCpp,
    uiAppendTextCpp,
    uiClassCpp,
    uiClassNameRefusal,
    uiCreateElementCpp,
    uiDocumentRootCpp,
    uiElementTagRefusal,
    uiFindElementByIdCpp,
    uiFirstChildNodeCpp,
    uiInsertChildCpp,
    uiInsertTextCpp,
    uiMatchesElementCpp,
    uiQueryElementCpp,
    uiQueryElementsCpp,
    uiRemoveChildCpp,
    uiRemoveCpp,
    uiReplaceChildrenCpp,
    uiSetAttributeCpp,
    uiHasAttributeCpp,
    uiClickCpp,
    canvasFocusCpp,
    uiFocusCpp,
} from "../compiler/ui-operations.js";
import {
    CANVAS_2D_METHODS,
    canvas2DCallCpp,
    canvas2DMethod,
} from "../compiler/canvas-2d.js";
import { uiQuerySelectorList, uiSelectorListCpp } from "../ui-selector.js";
import {
    uiQueryMarkupAmongCpp,
    uiQueryMarkupCpp,
    type UiMarkupElement,
    type UiMarkupQuery,
} from "../compiler/ui-static-markup.js";
import type { MarkupQuerySpelling } from "./engine-reach.js";
import { authoredMarkupCpp, type AuthoredSpelling } from "./emit-dom.js";
import {
    snakeCase,
    stringLiteral as cppStringLiteral,
} from "../cpp-literals.js";
import { MEDIA_QUERY, windowViewportSizeCpp } from "../compiler/canvas.js";
import {
    AUDIO_NODE_FACTORIES,
    AUDIO_PARAM_SCHEDULES,
} from "../compiler/web-audio-members.js";
import { webAudioMemberCall } from "../lowering/web-platform-schema.js";
import { regexpConstruction } from "../compiler/regexp-unicode.js";
import {
    cssPropertyName,
    cssStylePropertyName,
    nativeUiStyleProperty,
    uiGetStylePropertyCpp,
    uiRemoveStylePropertyCpp,
} from "../compiler/ui-style-properties.js";
import { uiStyleSurfaceRefusal, uiStyleWrite } from "./emit-dom.js";
import {
    MATH_MEMBERS,
    describeMathArity,
    mathArityAccepts,
} from "../compiler/math-intrinsics.js";

import type ts from "typescript";
import { mayReachToJson } from "../compiler/type-facts.js";
import { jsonAbsenceCpp } from "../compiler/values/model.js";

/**
 * How emission holds a value: unboxed, as a `bbl::ir::Value`, or (an
 * engine object) as its native handle; `void` is no value.
 */
export type Held =
    | "number"
    | "string"
    | "boolean"
    | "bigint"
    | "value"
    | "void"
    /** A native DataView (`bbl::js::DataView`). */
    | "dataview"
    | { readonly kind: "handle"; readonly handle: EngineObjectKind }
    /** A native struct (`IrStorage.nativeStructs`), by reference. */
    | { readonly kind: "struct"; readonly id: number }
    /** A native typed array of `element`. */
    | { readonly kind: "array"; readonly element: Held }
    /** A native map of `key` to `value`. */
    | { readonly kind: "map"; readonly key: Held; readonly value: Held }
    /** A native map's entry a `for...of` gives, of `key` and `value`. */
    | { readonly kind: "entry"; readonly key: Held; readonly value: Held }
    /** A native set of `key`. */
    | { readonly kind: "set"; readonly key: Held }
    /** A native dictionary (`Record<string, V>`) of `value`. */
    | { readonly kind: "dictionary"; readonly value: Held }
    /** A primitive or native value that may be absent (`std::optional`). */
    | {
          readonly kind: "optional";
          readonly absent: "null" | "undefined";
          readonly value: Held;
      }
    /** A native closure: the cells of the function `fn` numbers. */
    | { readonly kind: "closure"; readonly fn: number }
    /** A native typed array of the C++ elements `elementType` names. */
    | { readonly kind: "typed"; readonly elementType: string };

export function heldHandle(handle: EngineObjectKind): Held {
    return { kind: "handle", handle };
}

export function heldStruct(id: number): Held {
    return { kind: "struct", id };
}

export function heldArray(element: Held): Held {
    return { kind: "array", element };
}

export function heldMap(key: Held, value: Held): Held {
    return { kind: "map", key, value };
}

export function heldEntry(key: Held, value: Held): Held {
    return { kind: "entry", key, value };
}

export function heldSet(key: Held): Held {
    return { kind: "set", key };
}

export function heldDictionary(value: Held): Held {
    return { kind: "dictionary", value };
}

export function heldOptional(absent: "null" | "undefined", value: Held): Held {
    return { kind: "optional", absent, value };
}

export function heldClosure(fn: number): Held {
    return { kind: "closure", fn };
}

export function heldTyped(elementType: string): Held {
    return { kind: "typed", elementType };
}

/** Structural equality for `Held` kinds, including nested containers and optionals. */
export function heldEquals(left: Held, right: Held): boolean {
    if (left === right) return true;
    if (typeof left === "string" || typeof right === "string") return false;
    switch (left.kind) {
        case "handle":
            return right.kind === "handle" && left.handle === right.handle;
        case "struct":
            return right.kind === "struct" && left.id === right.id;
        case "array":
            return (
                right.kind === "array" &&
                heldEquals(left.element, right.element)
            );
        case "map":
            return (
                right.kind === "map" &&
                heldEquals(left.key, right.key) &&
                heldEquals(left.value, right.value)
            );
        case "entry":
            return (
                right.kind === "entry" &&
                heldEquals(left.key, right.key) &&
                heldEquals(left.value, right.value)
            );
        case "set":
            return right.kind === "set" && heldEquals(left.key, right.key);
        case "dictionary":
            return (
                right.kind === "dictionary" &&
                heldEquals(left.value, right.value)
            );
        case "optional":
            return (
                right.kind === "optional" &&
                left.absent === right.absent &&
                heldEquals(left.value, right.value)
            );
        case "closure":
            return right.kind === "closure" && left.fn === right.fn;
        case "typed":
            return (
                right.kind === "typed" && left.elementType === right.elementType
            );
    }
}

/** Human-readable formatting of a `Held` kind for diagnostics and refusal messages. */
export function formatHeld(kind: Held): string {
    if (typeof kind === "string") return kind;
    switch (kind.kind) {
        case "handle":
            return `handle:${kind.handle}`;
        case "struct":
            return `struct:${kind.id}`;
        case "array":
            return `array:${formatHeld(kind.element)}`;
        case "map":
            return `map:${formatHeld(kind.key)}|${formatHeld(kind.value)}`;
        case "entry":
            return `entry:${formatHeld(kind.key)}|${formatHeld(kind.value)}`;
        case "set":
            return `set:${formatHeld(kind.key)}`;
        case "dictionary":
            return `dictionary:${formatHeld(kind.value)}`;
        case "optional":
            return `optional:${kind.absent}:${formatHeld(kind.value)}`;
        case "closure":
            return `closure:${kind.fn}`;
        case "typed":
            return `typed:${kind.elementType}`;
    }
}

/** The engine object a value held as `kind` is the handle of, if it is one. */
export function handleOf(kind: Held): EngineObjectKind | undefined {
    return typeof kind === "object" && kind.kind === "handle"
        ? kind.handle
        : undefined;
}

/** The struct a native struct reference holds. */
export function structOf(kind: Held): number | undefined {
    return typeof kind === "object" && kind.kind === "struct"
        ? kind.id
        : undefined;
}

/** The elements a native array holds. */
export function elementsOf(kind: Held): Held | undefined {
    return typeof kind === "object" && kind.kind === "array"
        ? kind.element
        : undefined;
}

/** A primitive or native value that may be absent: the absent value it stands for, and its value's kind. */
export function optionalOf(
    kind: Held,
): { readonly absent: "null" | "undefined"; readonly value: Held } | undefined {
    return typeof kind === "object" && kind.kind === "optional"
        ? { absent: kind.absent, value: kind.value }
        : undefined;
}

/** The keys and values a native map holds. */
export function entriesOf(
    kind: Held,
): { readonly key: Held; readonly value: Held } | undefined {
    return typeof kind === "object" && kind.kind === "map"
        ? { key: kind.key, value: kind.value }
        : undefined;
}

/** The key and value of a native map's entry a `for...of` gives. */
export function entryOf(
    kind: Held,
): { readonly key: Held; readonly value: Held } | undefined {
    return typeof kind === "object" && kind.kind === "entry"
        ? { key: kind.key, value: kind.value }
        : undefined;
}

/** The members a native set holds. */
export function membersOf(kind: Held): Held | undefined {
    return typeof kind === "object" && kind.kind === "set"
        ? kind.key
        : undefined;
}

/** The values a native dictionary (`Record<string, V>`) holds. */
export function dictionaryOf(kind: Held): Held | undefined {
    return typeof kind === "object" && kind.kind === "dictionary"
        ? kind.value
        : undefined;
}

/** The C++ elements of a native typed array (`bbl::js::TypedArray`). */
export function typedOf(kind: Held): string | undefined {
    return typeof kind === "object" && kind.kind === "typed"
        ? kind.elementType
        : undefined;
}

/** The function a native closure calls, by its index in the program: its cells are what it holds. */
export function closureOf(kind: Held): number | undefined {
    return typeof kind === "object" && kind.kind === "closure"
        ? kind.fn
        : undefined;
}

/** A constant operand's value. */
export type IntrinsicConstant =
    number | string | boolean | bigint | null | undefined;

/** An intrinsic call's receiver or argument, spelled as it is held. */
export interface IntrinsicOperand {
    readonly cpp: string;
    readonly held: Held;
    /** A receiver read the call reads in place (`Spelled.borrowed`). */
    readonly borrowed?: string;
    /** The source node of an IR `await` emitted while spelling this operand, if any. */
    readonly awaitNode?: ts.Node;
    readonly spread: boolean;
    /** Its value where it is a constant. */
    readonly constant: { readonly value: IntrinsicConstant } | undefined;
    /** Its function's parameter count where it is a closure the call creates. */
    readonly closureParameters?: number;
    /**
     * Its function's parameter count where it is a program function
     * (`callbackFunction`): a closure the call creates, or one a local
     * declared once holds.
     */
    readonly functionParameters?: number;
    /**
     * Where that function takes one parameter, what it does with it: the
     * members it reads anywhere, the methods it calls directly on it in
     * its own body, whether it is async; undefined where it does anything
     * else with it (`eventParameterUse`).
     */
    readonly eventUse?: EventParameterUse;
    /**
     * Where it takes one parameter it passes on, no method of its event
     * called anywhere (`eventMethodCalled`): its event's record is
     * `passedEventUse`'s.
     */
    readonly passesEvent?: () => boolean;
    /** Its whole value where it is an object or array generation knows (an options literal). */
    readonly known?: GenerationValue;
    /** Every value generation knows it may hold wherever the call runs (`possibleValues`); undefined where one is unknown. */
    readonly possible?: () => readonly GenerationValue[] | undefined;
}

export interface IntrinsicCall {
    readonly name: string;
    /** Whether the call is a construction (`new Date()`), not a call (`Date()`). */
    readonly construct: boolean;
    readonly receiver: IntrinsicOperand | undefined;
    readonly arguments: readonly IntrinsicOperand[];
    /** How storage holds the call's value. */
    readonly result?: Held;
}

/** What spelling an intrinsic takes from emission. */
export interface IntrinsicSpelling {
    /** The operands as a `bbl::js::Array` of values, a spread operand's iteration appended. */
    array(operands: readonly IntrinsicOperand[]): string;
    /** The operand held as `held`: boxed or unboxed; refuses another conversion. */
    convert(operand: IntrinsicOperand, held: Held): string;
    /** The operand's ToString. */
    string(operand: IntrinsicOperand): string;
    /** The operand's ToNumber, as a library operation reads a number argument. */
    number(operand: IntrinsicOperand): string;
    refuse(message: string): never;
    /** The declarations the engine reach lowered for the call where it is `setAttribute("style", known)`. */
    styleAttribute(): string | undefined;
    /** The C++ naming the program's engine where the call is, or undefined in a program without one. */
    engine(): string | undefined;
    /** Whether the program runs as a window application (an application realm). */
    realm(): boolean;
    /** The C++ naming the engine the program creates, or undefined in a program without one. */
    programEngine(): string | undefined;
    /** The IR expression of the call's argument at `index`; undefined where it has none. */
    argument(index: number): IrExpression | undefined;
    /** Whether the call's receiver is the canvas the program's engine was created on (`EngineFacts.engineCanvases`). */
    engineCanvasReceiver(): boolean;
    /** The DOM library interface the call's receiver is typed as (`HTMLCanvasElement`); undefined for another. */
    receiverInterface(): string | undefined;
    /**
     * Where the call is `new Worker(url, { type: "module" })` in a worker
     * application, its module's entry (`WorkerCompilation.register`, which
     * refuses another shape); undefined elsewhere.
     */
    workerEntry(): string | undefined;
    /** Whether the program is a worker module, whose global is its worker's (`self`). */
    workerModule(): boolean;
    /**
     * The engine whose surface canvas the call's receiver is, outside an
     * application realm (`EngineFacts.surfaceCanvases`); undefined for
     * another receiver.
     */
    surfaceCanvasEngine(): string | undefined;
    /**
     * The client box of the call's receiver where it is the canvas that is
     * the engine's surface outside an application realm (`EngineFacts.surfaceCanvases`),
     * each dimension's C++ (`canvasSizeCpp`); undefined for another receiver.
     */
    surfaceClientBox():
        { readonly width: string; readonly height: string } | undefined;
    /**
     * The elements of known markup the call finds, where it is a query the
     * reach resolved; where a run chooses the markup, every element of its
     * alternatives and the query a run tests them with.
     */
    markupQuery(): MarkupQuerySpelling | undefined;
    authoredMarkup(): AuthoredSpelling | undefined;
    selectorAlternatives(): readonly string[] | undefined;
    /**
     * The fetch over the packaged files the reach registered for the call,
     * by the URL it selects with (`packagedFetchCpp`); undefined for another.
     */
    packagedFetch(): ((selected: string) => string) | undefined;
    /**
     * Whether the call is an event method call a record listener reading
     * its event makes on it during its dispatch, which its record serves
     * (`servedEventMethodCalls`).
     */
    servedEventMethod(): boolean;
    /**
     * The document's live location where the program navigates its window
     * (`runtimeLocationSearchCpp`, `runtimeLocationHrefCpp`); undefined where it does not.
     */
    runtimeLocation():
        { readonly search: string; readonly href: string } | undefined;
}

/** An intrinsic's C++ and how its result is held. */
export interface SpelledIntrinsic {
    readonly cpp: string;
    readonly held: Held;
}

type Speller = (
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
) => SpelledIntrinsic;

/** An intrinsic row carrying its native features and optional IR runtime header. */
interface NativeIntrinsicRow {
    readonly name: string;
    readonly spell: Speller;
    readonly features: readonly Feature[];
    readonly header?: string;
}

const infinity = "std::numeric_limits<double>::infinity()";

/** The console methods programs call, also as function values: each is erased. */
const CONSOLE_METHODS = ["log", "error", "warn", "info", "debug"] as const;

/** The arguments, none spread, between `min` and `max` of them. */
function plainArguments(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
    min: number,
    max: number,
): readonly IntrinsicOperand[] {
    if (call.arguments.some((argument) => argument.spread))
        spelling.refuse(`${call.name} with a spread argument is not spelled.`);
    if (call.arguments.length < min || call.arguments.length > max)
        spelling.refuse(
            `${call.name} takes ${min === max ? min : `${min} to ${max}`} argument(s), not ${call.arguments.length}.`,
        );
    return call.arguments;
}

/**
 * The arguments of a variadic operation, spreads allowed (`push(...xs)`):
 * at least `min` of them unless one spreads.
 */
function spreadableArguments(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
    min: number,
): readonly IntrinsicOperand[] {
    if (
        !call.arguments.some((argument) => argument.spread) &&
        call.arguments.length < min
    )
        spelling.refuse(
            `${call.name} takes at least ${min} argument(s), not ${call.arguments.length}.`,
        );
    return call.arguments;
}

/** A `Number.prototype` method's receiver as a number: one held as a value is checked to be one. */
function numberReceiver(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
    method: string,
): string {
    const operand =
        call.receiver ??
        spelling.refuse(`${call.name} is called without its receiver.`);
    return operand.held === "number"
        ? operand.cpp
        : `bbl::ir::number_receiver(${spelling.convert(operand, "value")}, ${JSON.stringify(method)})`;
}

/** The receiver held as `held`. */
function receiver(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
    held: Held,
): string {
    const operand =
        call.receiver ??
        spelling.refuse(`${call.name} is called without its receiver.`);
    return held === "value" && operand.borrowed !== undefined
        ? operand.borrowed
        : spelling.convert(operand, held);
}

/** The elements a native array receiver holds (`array:${element}`). */
function nativeElements(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
): Held {
    return (
        elementsOf(call.receiver?.held ?? "value") ??
        spelling.refuse(`${call.name} is called without a native array.`)
    );
}

/**
 * The native array methods calling their first argument back with each
 * element, by how their result is held (undefined: as the callback decides).
 */
const NATIVE_ARRAY_CALLBACKS = [
    ["forEach", "void"],
    ["some", "boolean"],
    ["every", "boolean"],
    ["findIndex", "number"],
    ["find", undefined],
    ["filter", undefined],
    ["map", undefined],
    ["sort", undefined],
] as const;

/** The index of the callback a native array method calls with each element (`NATIVE_ARRAY_CALLBACKS`), where it takes one. */
export function nativeArrayCallbackIndex(name: string): number | undefined {
    return NATIVE_ARRAY_CALLBACKS.some(
        ([method]) => `Array.prototype.${method}` === name,
    )
        ? 0
        : undefined;
}

/**
 * The `Array.prototype` methods of a native array (storage's typed
 * array): its elements held as they are; a callback is the direct lambda
 * emission spells (`directCallback`), taking an element and its index.
 */
export const NATIVE_ARRAY_INTRINSICS: ReadonlyMap<string, Speller> = new Map<
    string,
    Speller
>([
    [
        "Array.prototype.push",
        (call, spelling) => {
            const element = nativeElements(call, spelling);
            // A spread native array's elements, appended in order.
            if (call.arguments.some((item) => item.spread))
                return {
                    cpp: `[&]() { auto&& values = ${call.receiver!.cpp}; ${call.arguments
                        .map((item) =>
                            item.spread
                                ? `bbl::js::array_append(values, ${spelling.convert(item, call.receiver!.held)});`
                                : `values.push_back(${spelling.convert(item, element)});`,
                        )
                        .join(
                            " ",
                        )} return static_cast<double>(values.size()); }()`,
                    held: "number",
                };
            const items = plainArguments(call, spelling, 0, Infinity);
            return {
                cpp: `bbl::ir::native_push(${[call.receiver!.cpp, ...items.map((item) => spelling.convert(item, element))].join(", ")})`,
                held: "number",
            };
        },
    ],
    [
        "Array.prototype.join",
        (call, spelling) => {
            const element = nativeElements(call, spelling);
            if (
                element !== "number" &&
                element !== "string" &&
                element !== "boolean"
            )
                spelling.refuse(
                    "join over a native array of objects is not spelled yet.",
                );
            const [separator] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: `bbl::ir::native_join(${call.receiver!.cpp}, ${separator ? spelling.convert(separator, "string") : 'std::string(",")'})`,
                held: "string",
            };
        },
    ],
    [
        "Array.prototype.pop",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            const element = nativeElements(call, spelling);
            // Held as a primitive that may be absent: none when empty.
            const result = call.result;
            const optional = result ? optionalOf(result) : undefined;
            if (optional && heldEquals(optional.value, element))
                return {
                    cpp: `bbl::ir::native_pop_optional(${call.receiver!.cpp})`,
                    held: result!,
                };
            return {
                cpp: `bbl::ir::native_pop(${call.receiver!.cpp})`,
                held: element,
            };
        },
    ],
    [
        "Array.prototype.splice",
        (call, spelling) => {
            const element = nativeElements(call, spelling);
            // `splice(at, count, ...values)` of a native array's values.
            const spread = call.arguments.at(-1);
            if (call.arguments.length === 3 && spread?.spread) {
                const [start, count] = call.arguments;
                return {
                    cpp: `bbl::ir::native_splice_spread(${call.receiver!.cpp}, ${spelling.convert(start!, "number")}, std::optional<double>(${spelling.convert(count!, "number")}), ${spelling.convert(spread, call.receiver!.held)})`,
                    held: call.receiver!.held,
                };
            }
            const [start, count, ...items] = plainArguments(
                call,
                spelling,
                1,
                Infinity,
            );
            return {
                cpp: `bbl::ir::native_splice(${[
                    call.receiver!.cpp,
                    spelling.convert(start!, "number"),
                    count
                        ? `std::optional<double>(${spelling.convert(count, "number")})`
                        : "std::optional<double>()",
                    ...items.map((item) => spelling.convert(item, element)),
                ].join(", ")})`,
                held: call.receiver!.held,
            };
        },
    ],
    [
        "Array.prototype.fill",
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::native_fill(${call.receiver!.cpp}, ${spelling.convert(value!, nativeElements(call, spelling))})`,
                held: call.receiver!.held,
            };
        },
    ],
    [
        "Array.prototype.slice",
        (call, spelling) => {
            const bounds = plainArguments(call, spelling, 0, 2).map(
                (bound) =>
                    `std::optional<double>(${spelling.convert(bound, "number")})`,
            );
            return {
                cpp: `bbl::ir::native_slice(${[call.receiver!.cpp, ...bounds].join(", ")})`,
                held: call.receiver!.held,
            };
        },
    ],
    ...(["indexOf", "includes"] as const).map((method): [string, Speller] => [
        `Array.prototype.${method}`,
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 1, 1);
            const operands = `${call.receiver!.cpp}, ${spelling.convert(value!, nativeElements(call, spelling))}`;
            return method === "indexOf"
                ? {
                      cpp: `bbl::js::array_index_of(${operands})`,
                      held: "number",
                  }
                : {
                      cpp: `bbl::js::array_includes(${operands})`,
                      held: "boolean",
                  };
        },
    ]),
    ...NATIVE_ARRAY_CALLBACKS.map(([method, result]): [string, Speller] => [
        `Array.prototype.${method}`,
        (call, spelling) => {
            const [callback] = plainArguments(call, spelling, 1, 1);
            if (
                method === "find" &&
                structOf(nativeElements(call, spelling)) === undefined
            )
                return {
                    cpp: `bbl::ir::native_find_value(${call.receiver!.cpp}, ${callback!.cpp})`,
                    held: "value",
                };
            const cpp = `bbl::ir::native_${snakeCase(method)}(${call.receiver!.cpp}, ${callback!.cpp})`;
            // A map held dynamically: an array of the values it returns.
            if (method === "map" && call.result === "value")
                return { cpp: `bbl::ir::Value(${cpp})`, held: "value" };
            return {
                cpp,
                held:
                    result ??
                    (method === "map"
                        ? (call.result ??
                          spelling.refuse(
                              "A native map's result is not native.",
                          ))
                        : method === "find"
                          ? nativeElements(call, spelling)
                          : call.receiver!.held),
            };
        },
    ]),
]);

/** A native map receiver's keys and values. */
function nativeEntries(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
): { readonly key: Held; readonly value: Held } {
    return (
        entriesOf(call.receiver?.held ?? "value") ??
        spelling.refuse(`${call.name} is called without a native map.`)
    );
}

/**
 * The `Map.prototype` methods of a native map (storage's typed map): its
 * keys and values held as they are; a missing key's value is none, or
 * undefined where the read is dynamic (`call.result`).
 */
export const NATIVE_MAP_INTRINSICS: ReadonlyMap<string, Speller> = new Map<
    string,
    Speller
>([
    [
        "Map.prototype.get",
        (call, spelling) => {
            const { key, value } = nativeEntries(call, spelling);
            const [given] = plainArguments(call, spelling, 1, 1);
            const read = `(${call.receiver!.cpp}, ${spelling.convert(given!, key)})`;
            // Held dynamically: undefined where absent; held as a primitive
            // that may be absent: none there.
            const result = call.result;
            const optional = result ? optionalOf(result) : undefined;
            if (optional && heldEquals(optional.value, value))
                return {
                    cpp: `bbl::ir::native_map_find${read}`,
                    held: result!,
                };
            return call.result === "value" && structOf(value) === undefined
                ? { cpp: `bbl::ir::native_map_value${read}`, held: "value" }
                : { cpp: `bbl::ir::native_map_get${read}`, held: value };
        },
    ],
    [
        "Map.prototype.set",
        (call, spelling) => {
            const { key, value } = nativeEntries(call, spelling);
            const [given, stored] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::native_map_set(${call.receiver!.cpp}, ${spelling.convert(given!, key)}, ${spelling.convert(stored!, value)})`,
                held: call.receiver!.held,
            };
        },
    ],
    ...(["has", "delete"] as const).map((method): [string, Speller] => [
        `Map.prototype.${method}`,
        (call, spelling) => {
            const { key } = nativeEntries(call, spelling);
            const [given] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `${call.receiver!.cpp}.${method === "has" ? "has" : "erase"}(${spelling.convert(given!, key)})`,
                held: "boolean",
            };
        },
    ]),
    [
        "Map.prototype.clear",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            nativeEntries(call, spelling);
            return { cpp: `${call.receiver!.cpp}.clear()`, held: "void" };
        },
    ],
]);

/** A native set receiver's members' kind. */
function nativeMembers(call: IntrinsicCall, spelling: IntrinsicSpelling): Held {
    return (
        membersOf(call.receiver?.held ?? "value") ??
        spelling.refuse(`${call.name} is called without a native set.`)
    );
}

/** The intrinsics taking a native array spread as it is (`Math.min(...values)`). */
export const NATIVE_SPREAD_INTRINSICS: ReadonlySet<string> = new Set([
    "Math.min",
    "Math.max",
]);

type NativeContainerKind = "collection" | "typed" | "dataview" | "array";

function nativeContainerMembers(
    entries: Readonly<
        Record<string, { readonly key: string; readonly nativeMember?: string }>
    >,
): Readonly<Record<string, string>> {
    const members: Record<string, string> = {};
    for (const entry of Object.values(entries)) {
        if (entry.nativeMember !== undefined) {
            members[entry.key] = entry.nativeMember;
        }
    }
    return members;
}

/**
 * The properties a native container answers, by its kind (a map's or a
 * set's, a typed array's, a DataView's, an array's), each with the native
 * member it reads — derived from `BUILTIN_ACCESSOR_KEYS`.
 */
const NATIVE_CONTAINER_PROPERTIES: Readonly<
    Record<NativeContainerKind, Readonly<Record<string, string>>>
> = {
    collection: nativeContainerMembers(BUILTIN_ACCESSOR_KEYS.collection),
    typed: nativeContainerMembers(BUILTIN_ACCESSOR_KEYS.typed),
    dataview: nativeContainerMembers(BUILTIN_ACCESSOR_KEYS.dataview),
    array: nativeContainerMembers(BUILTIN_ACCESSOR_KEYS.array),
};

/** The native member a native container's property reads (`NATIVE_CONTAINER_PROPERTIES`); undefined for another property. */
export function nativeContainerProperty(
    kind: keyof typeof NATIVE_CONTAINER_PROPERTIES,
    name: string,
): string | undefined {
    const properties = NATIVE_CONTAINER_PROPERTIES[kind];
    return Object.hasOwn(properties, name) ? properties[name] : undefined;
}

/**
 * A typed array's method an intrinsic names (`Float32Array.prototype.fill`):
 * its C++ element and the method; undefined for another name.
 */
export function typedArrayMethod(
    name: string,
): { readonly element: string; readonly method: string } | undefined {
    const at = name.indexOf(".prototype.");
    const element = at > 0 && typedArrayClassElementCpp(name.slice(0, at));
    return element
        ? { element, method: name.slice(at + ".prototype.".length) }
        : undefined;
}

/**
 * The methods of a native typed array (storage's typed array), by method
 * (`typedArrayMethod`): its fill (each element stored), a range of it (a
 * copy with slice, a view with subarray; relative bounds, absent ones the
 * whole array) and set (another's elements copied in, at an offset).
 */
export const NATIVE_TYPED_INTRINSICS: ReadonlyMap<string, Speller> = new Map<
    string,
    Speller
>([
    [
        "fill",
        (call, spelling) => ({
            cpp: `bbl::ir::native_typed_fill(${call.receiver!.cpp}, ${spelling.convert(call.arguments[0]!, "number")})`,
            held: call.receiver!.held,
        }),
    ],
    ...(["slice", "subarray"] as const).map((range): [string, Speller] => [
        range,
        (call, spelling) => ({
            cpp: `bbl::js::typed_array_${range}(${call.receiver!.cpp}, ${call.arguments[0] ? spelling.convert(call.arguments[0], "number") : "0.0"}, ${call.arguments[1] ? spelling.convert(call.arguments[1], "number") : "std::numeric_limits<double>::infinity()"})`,
            held: call.receiver!.held,
        }),
    ]),
    [
        "set",
        (call, spelling) => ({
            cpp: jsTypedArraySet(
                call.receiver!.cpp,
                spelling.convert(call.arguments[0]!, call.receiver!.held),
                call.arguments[1]
                    ? spelling.convert(call.arguments[1], "number")
                    : "0.0",
            ),
            held: "void",
        }),
    ],
    [
        "map",
        (call, spelling) => ({
            cpp: `bbl::ir::native_typed_map(${call.receiver!.cpp}, ${spelling.convert(call.arguments[0]!, "value")}${call.arguments[1] ? `, ${spelling.convert(call.arguments[1], "value")}` : ""})`,
            held: call.receiver!.held,
        }),
    ],
]);

/**
 * The `Set.prototype` methods of a native set (storage's typed set): its
 * members held as they are, each taken as their kind.
 */
export const NATIVE_SET_INTRINSICS: ReadonlyMap<string, Speller> = new Map<
    string,
    Speller
>([
    ...(["add", "has", "delete"] as const).map((method): [string, Speller] => [
        `Set.prototype.${method}`,
        (call, spelling) => {
            const member = nativeMembers(call, spelling);
            const [given] = plainArguments(call, spelling, 1, 1);
            const value = spelling.convert(given!, member);
            // `add` returns the set.
            return method === "add"
                ? {
                      cpp: `${call.receiver!.cpp}.add(${value})`,
                      held: call.receiver!.held,
                  }
                : {
                      cpp: `${call.receiver!.cpp}.${method === "has" ? "has" : "erase"}(${value})`,
                      held: "boolean",
                  };
        },
    ]),
    [
        "Set.prototype.clear",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            nativeMembers(call, spelling);
            return { cpp: `${call.receiver!.cpp}.clear()`, held: "void" };
        },
    ],
]);

/**
 * `new Float32Array(source)` held dynamically of a native number array or
 * typed array: a dynamic typed array of its elements; undefined for
 * another construction.
 */
export function dynamicTypedConstruction(name: string): Speller | undefined {
    const typed = typedArrayClassElementCpp(name);
    if (!typed) return undefined;
    return (call, spelling) => {
        const [source] = plainArguments(call, spelling, 1, 1);
        return {
            cpp: `bbl::ir::typed_value_from<${typed}>(${source!.cpp})`,
            held: "value",
        };
    };
}

/**
 * A construction storage holds as the native array `result`, of C++
 * `type` (`new Array(n)`: its holes none); undefined for another.
 */
export function nativeArrayConstruction(
    name: string,
    result: Held,
    type: string,
): Speller | undefined {
    if (name === "Array.from")
        // `Array.from({ length }, f)`: f's results (`directCallback`).
        return (call, spelling) => {
            const [length, callback] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::native_from_length(${length!.cpp}, ${callback!.cpp})`,
                held: result,
            };
        };
    const typed = typedArrayClassElementCpp(name);
    if (typed && typedOf(result) !== undefined)
        // A typed array of a length, of a native number array's elements,
        // or a view of an ArrayBuffer (a dynamic value) at an offset.
        return (call, spelling) => {
            const [source, offset, length] = plainArguments(
                call,
                spelling,
                0,
                3,
            );
            return {
                cpp: !source
                    ? `${type}()`
                    : elementsOf(source.held) === "number" ||
                        typedOf(source.held) !== undefined
                      ? `bbl::ir::native_typed_from<${typed}>(${source.cpp})`
                      : source.held === "value"
                        ? `bbl::ir::native_typed_view<${typed}>(${source.cpp}, ${offset ? spelling.convert(offset, "number") : "0.0"}${length ? `, ${spelling.convert(length, "number")}` : ""})`
                        : `bbl::ir::native_typed_of_length<${typed}>(${spelling.convert(source, "number")})`,
                held: result,
            };
        };
    if (name === "Map" && entriesOf(result) !== undefined)
        return (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return { cpp: `${type}()`, held: result };
        };
    // A set, empty or of a native array's elements.
    const setMember = membersOf(result);
    if (name === "Set" && setMember !== undefined)
        return (call, spelling) => {
            const [members] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: members
                    ? `${type}(${spelling.convert(members, heldArray(setMember))})`
                    : `${type}()`,
                held: result,
            };
        };
    if (name !== "Array" || elementsOf(result) === undefined) return undefined;
    return (call, spelling) => {
        const [length] = plainArguments(call, spelling, 0, 1);
        return {
            cpp: length
                ? `${type}(bbl::js::array_from_length(${spelling.convert(length, "number")}))`
                : `${type}()`,
            held: result,
        };
    };
}

function mathRows(): [string, Speller][] {
    return [...MATH_MEMBERS].map(([member, row]): [string, Speller] => [
        `Math.${member}`,
        (call, spelling) => {
            // `Math.max(...xs)` and `Math.min(...xs)`: over the values the spread gives.
            const [spread] = call.arguments;
            if (
                (member === "max" || member === "min") &&
                call.arguments.length === 1 &&
                spread!.spread &&
                elementsOf(spread!.held) === "number"
            )
                return {
                    cpp: `bbl::ir::native_extremum(${spread!.cpp}, ${member === "max"})`,
                    held: "number",
                };
            if (
                (member === "max" || member === "min") &&
                call.arguments.some((argument) => argument.spread)
            )
                return {
                    cpp: `bbl::ir::math_extremum(${spelling.array(call.arguments)}, ${member === "max"})`,
                    held: "number",
                };
            const values = plainArguments(
                call,
                spelling,
                0,
                Number.POSITIVE_INFINITY,
            );
            if (!mathArityAccepts(row, values.length))
                spelling.refuse(
                    `Math.${member} takes ${describeMathArity(row)}.`,
                );
            const statics = values.map((argument) =>
                typeof argument.constant?.value === "number"
                    ? argument.constant.value
                    : undefined,
            );
            return {
                cpp: `static_cast<double>(${row.cpp(
                    values.map((argument) => spelling.number(argument)),
                    statics,
                )})`,
                held: "number",
            };
        },
    ]);
}

/**
 * How a library operation reads an argument: held as it is, or, for
 * `"end"`, as a position whose undefined is the end (`endsWith`,
 * `slice`'s end), which ToNumber's NaN is not.
 */
type Parameter = Held | "end";

/** An argument as a library parameter takes it: a number by ToNumber. */
function parameter(
    spelling: IntrinsicSpelling,
    argument: IntrinsicOperand,
    held: Parameter,
): string {
    if (held === "end")
        return argument.held === "value"
            ? `bbl::ir::end_position(${spelling.convert(argument, "value")})`
            : spelling.number(argument);
    return held === "number"
        ? spelling.number(argument)
        : spelling.convert(argument, held);
}

/** A `String.prototype` method of the receiver, its arguments held as `parameters`. */
function stringMethod(
    helper: string,
    parameters: readonly Parameter[],
    required: number,
    result: Held,
): Speller {
    return (call, spelling) => {
        const values = plainArguments(
            call,
            spelling,
            required,
            parameters.length,
        ).map((argument, index) =>
            parameter(spelling, argument, parameters[index]!),
        );
        return {
            cpp: `bbl::js::${helper}(${[receiver(call, spelling, "string"), ...values].join(", ")})`,
            held: result,
        };
    };
}

/** An `Array.prototype` method over the receiver and dynamic arguments. */
function arrayMethod(
    helper: string,
    parameters: readonly Parameter[],
    required: number,
    result: Held,
): Speller {
    return (call, spelling) => {
        const values = plainArguments(
            call,
            spelling,
            required,
            parameters.length,
        ).map((argument, index) =>
            parameter(spelling, argument, parameters[index]!),
        );
        return {
            cpp: `bbl::ir::${helper}(${[receiver(call, spelling, "value"), ...values].join(", ")})`,
            held: result,
        };
    };
}

/**
 * A library function of one value (`Number(x)`, `Array.isArray(x)`): the
 * runtime's function of a dynamic value; a missing argument is undefined.
 */
function valueFunction(helper: string, result: Held): Speller {
    return (call, spelling) => {
        const [value] = plainArguments(call, spelling, 0, 1);
        return {
            cpp: `bbl::ir::${helper}(${optionalValue(spelling, value)})`,
            held: result,
        };
    };
}

/** An `Array.prototype` method of the receiver and any number of dynamic items (`unshift`, `concat`). */
function variadicArrayMethod(helper: string, result: Held): Speller {
    return (call, spelling) => {
        return {
            cpp: `bbl::ir::${helper}(${receiver(call, spelling, "value")}, ${spelling.array(spreadableArguments(call, spelling, 0))})`,
            held: result,
        };
    };
}

/** A runtime function of its dynamic arguments, between `min` and `max` of them. */
function dynamicFunction(
    helper: string,
    min: number,
    max: number,
    result: Held,
    receiverHeld?: Held,
): Speller {
    return (call, spelling) => {
        const values = plainArguments(call, spelling, min, max).map(
            (argument) => spelling.convert(argument, "value"),
        );
        return {
            cpp: `bbl::ir::${helper}(${[...(receiverHeld ? [receiver(call, spelling, receiverHeld)] : []), ...values].join(", ")})`,
            held: result,
        };
    };
}

/** The program's engine a DOM operation runs on. */
function domEngine(spelling: IntrinsicSpelling): string {
    return (
        spelling.engine() ??
        spelling.refuse(
            "A DOM operation in a program without its engine is not spelled yet.",
        )
    );
}

/** A DOM element operand: one held boxed in a dynamic place unboxes, checked to be one. */
function element(
    operand: IntrinsicOperand | undefined,
    spelling: IntrinsicSpelling,
    what: string,
    refusal = `${what} is not a DOM element the IR holds.`,
): string {
    return (operand && handleOf(operand.held) === "ui-element") ||
        operand?.held === "value"
        ? spelling.convert(operand, heldHandle("ui-element"))
        : spelling.refuse(refusal);
}

/**
 * The retained UI's element operations (`ui-operations.ts`), on a program's
 * engine: elements created with a tag
 * generation knows, appended, their attributes and class lists written.
 * An element is its `handle:ui-element`, a class list its element's.
 */
function uiRows(): [string, Speller][] {
    const known = (
        operand: IntrinsicOperand | undefined,
        spelling: IntrinsicSpelling,
        what: string,
    ): string => {
        const value = operand?.constant?.value;
        return typeof value === "string"
            ? value
            : spelling.refuse(`${what} is a string generation knows.`);
    };
    /**
     * A retained element: its tag one generation knows, or read at run
     * time where every tag a run may pass is one, each written lowercase.
     */
    const createElement: Speller = (call, spelling) => {
        const [tag] = plainArguments(call, spelling, 1, 1);
        const tags = tag?.possible?.() ?? [];
        if (tags.length === 0 || tags.some((each) => typeof each !== "string"))
            spelling.refuse(
                "A created element's tag is a string generation knows, or one of strings it knows.",
            );
        const names = tags as readonly string[];
        for (const name of names) {
            const refusal = uiElementTagRefusal(name, "Native UI element");
            if (refusal) spelling.refuse(refusal);
            const lower = name.toLowerCase();
            if (lower === "video")
                spelling.refuse("A created video element is not spelled yet.");
            if (lower === "caption") spelling.refuse(CAPTION_ELEMENT_REFUSAL);
            // Its text is a script, which does not run natively; a style
            // element's sheet is its text's store (`uiStyleSheetCpp`).
            if (lower === "script")
                spelling.refuse(
                    "A created <script> element is not spelled yet.",
                );
        }
        const [only] = names;
        if (
            names.length > 1 &&
            names.some((name) => name !== name.toLowerCase())
        )
            spelling.refuse(
                "A created element's tag chosen at run time is written lowercase.",
            );
        return {
            cpp: uiCreateElementCpp(
                domEngine(spelling),
                names.length === 1 && only !== undefined
                    ? cppStringLiteral(only.toLowerCase())
                    : spelling.convert(tag!, "string"),
            ),
            held: heldHandle("ui-element"),
        };
    };
    /**
     * A retained SVG element (`svgCreationRefusal`): its tag one generation
     * knows, or read at run time where every tag a run may pass is one.
     */
    const createElementNS: Speller = (call, spelling) => {
        const [namespace, tag] = plainArguments(call, spelling, 2, 2);
        const space = known(
            namespace,
            spelling,
            "A created element's namespace",
        );
        const tags = tag?.possible?.() ?? [];
        if (tags.length === 0)
            spelling.refuse(
                "A created SVG element's tag is a string generation knows, or one of strings it knows.",
            );
        for (const each of tags)
            if (typeof each !== "string")
                spelling.refuse("A created SVG element's tag is a string.");
            else {
                const refusal = svgCreationRefusal(space, each);
                if (refusal) spelling.refuse(refusal);
            }
        const [only] = tags;
        return {
            cpp: uiCreateElementCpp(
                domEngine(spelling),
                tags.length === 1 && typeof only === "string"
                    ? cppStringLiteral(only)
                    : spelling.convert(tag!, "string"),
                true,
            ),
            held: heldHandle("ui-element"),
        };
    };
    /**
     * `append`, or `replaceChildren` (`replace`): the parent once, its
     * children removed first where it replaces them, then its new nodes in
     * order. Spread nodes come as one array of values: each, as a node held
     * as a value, a string, a text node's, or an element, unboxed checked.
     */
    const appendNodes =
        (replace: boolean): Speller =>
        (call, spelling) => {
            const parent = element(
                call.receiver,
                spelling,
                `${replace ? "replaceChildren" : "append"}'s parent`,
            );
            const native = domEngine(spelling);
            const cleared = replace
                ? `static_cast<void>(${uiReplaceChildrenCpp(native, "parent")}); `
                : "";
            // A value `node`: a string's text, else an element.
            const appendValue = `if (const auto* text = node.get_if<std::string>()) ${uiAppendTextCpp(native, "parent", "*text")}; else static_cast<void>(${uiAppendChildCpp(native, "parent", 'bbl::ir::unbox_engine<bbl::UiElementHandle>(node, "a DOM node")')});`;
            if (call.arguments.some((argument) => argument.spread))
                return {
                    cpp: `[&](const bbl::UiElementHandle parent) { ${cleared}for (const auto& node : ${spelling.array(call.arguments)}) { ${appendValue} } }(${parent})`,
                    held: "void",
                };
            const nodes = plainArguments(
                call,
                spelling,
                0,
                Number.POSITIVE_INFINITY,
            ).map((node) =>
                node.held === "string"
                    ? `static_cast<void>(${uiAppendTextCpp(native, "parent", node.cpp)});`
                    : node.held === "value"
                      ? `{ const bbl::ir::Value& node = ${node.cpp}; ${appendValue} }`
                      : `static_cast<void>(${uiAppendChildCpp(
                            native,
                            "parent",
                            element(node, spelling, "An appended node"),
                        )});`,
            );
            return {
                cpp: `[&](const bbl::UiElementHandle parent) { ${cleared}${nodes.join(" ")} }(${parent})`,
                held: "void",
            };
        };
    const classList =
        (method: "add" | "remove" | "toggle"): Speller =>
        (call, spelling) => {
            const list = element(
                call.receiver,
                spelling,
                "A class list's element",
            );
            const tokens =
                method === "toggle"
                    ? plainArguments(call, spelling, 1, 2).slice(0, 1)
                    : plainArguments(
                          call,
                          spelling,
                          1,
                          Number.POSITIVE_INFINITY,
                      );
            const names = tokens.map((token) => {
                const value = token.constant?.value;
                const refusal =
                    typeof value === "string"
                        ? uiClassNameRefusal(value)
                        : undefined;
                if (refusal) spelling.refuse(refusal);
                return spelling.string(token);
            });
            const native = domEngine(spelling);
            if (method !== "toggle")
                return {
                    cpp: `(${names
                        .map((name) =>
                            uiClassCpp(
                                native,
                                list,
                                name,
                                false,
                                String(method === "add"),
                            ),
                        )
                        .join(", ")})`,
                    held: "void",
                };
            const force = call.arguments[1];
            // A forced toggle sets the class to the force, which it yields.
            return force
                ? {
                      cpp: `[&](const bool force) { ${uiClassCpp(native, list, names[0]!, true, "force")}; return force; }(${spelling.convert(force, "boolean")})`,
                      held: "boolean",
                  }
                : {
                      cpp: uiClassCpp(native, list, names[0]!, true),
                      held: "boolean",
                  };
        };
    // The element of an id, or null: held as a value, boxed.
    const getElementById: Speller = (call, spelling) => {
        const [id] = plainArguments(call, spelling, 1, 1);
        return {
            cpp: `bbl::ir::nullable_engine(${uiFindElementByIdCpp(
                domEngine(spelling),
                id?.held === "string"
                    ? id.cpp
                    : spelling.refuse(
                          "An element id not held as a string is not spelled yet.",
                      ),
            )})`,
            held: "value",
        };
    };
    // A query's literal selector list, as retained queries parse it.
    const selectors = (
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
    ): string => {
        const [argument] = plainArguments(call, spelling, 1, 1);
        const raw = spelling.argument(0);
        const source =
            typeof argument?.constant?.value === "string"
                ? argument.constant.value
                : raw
                  ? generationValue(raw)
                  : undefined;
        if (typeof source === "string") {
            const list = uiQuerySelectorList(source);
            return "refusal" in list
                ? spelling.refuse(list.refusal)
                : uiSelectorListCpp(list, cppStringLiteral);
        }
        const alts = spelling.selectorAlternatives();
        if (alts && alts.length > 0) {
            if (alts.length === 1) {
                const list = uiQuerySelectorList(alts[0]!);
                return "refusal" in list
                    ? spelling.refuse(list.refusal)
                    : uiSelectorListCpp(list, cppStringLiteral);
            }
            const arms = alts.map((alt) => {
                const list = uiQuerySelectorList(alt);
                if ("refusal" in list) return spelling.refuse(list.refusal);
                return `if (sel == ${cppStringLiteral(alt)}) return ${uiSelectorListCpp(list, cppStringLiteral)};`;
            });
            return `[](const std::string& sel) -> std::vector<std::vector<bbl::UiSelectorStep>> { ${arms.join(" ")} throw std::logic_error("A query selector is outside the alternatives generation found."); }(${spelling.string(argument!)})`;
        }
        return spelling.refuse(
            "A query selector generation does not know is not spelled yet.",
        );
    };
    /** An element of the receiver's known markup (`uiQueryMarkupCpp`). */
    const markupElement = (
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
        node: UiMarkupElement,
    ): string =>
        uiQueryMarkupCpp(
            domEngine(spelling),
            element(call.receiver, spelling, "A query's element"),
            node,
            cppStringLiteral,
        );
    /** A query of the receiver's markup a run chooses (`uiQueryMarkupAmongCpp`). */
    const markupAmong = (
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
        nodes: readonly UiMarkupElement[],
        markupQuery: UiMarkupQuery,
        all: boolean,
    ): string =>
        uiQueryMarkupAmongCpp(
            domEngine(spelling),
            element(call.receiver, spelling, "A query's element"),
            nodes,
            markupQuery,
            all,
            cppStringLiteral,
        );
    /** The first element a query matches under `root` (the document's `{}`), or null, held boxed; in the receiver's known markup, its element. */
    const query =
        (root: "document" | "receiver", closest = false): Speller =>
        (call, spelling) => {
            const markup = spelling.markupQuery();
            if (markup?.query)
                return {
                    cpp: `bbl::ir::nullable_engine(${markupAmong(call, spelling, markup.nodes, markup.query, false)})`,
                    held: "value",
                };
            const [found] = markup?.nodes ?? [];
            return found
                ? {
                      cpp: markupElement(call, spelling, found),
                      held: heldHandle("ui-element"),
                  }
                : unmarkedQuery(root, closest)(call, spelling);
        };
    const unmarkedQuery =
        (root: "document" | "receiver", closest: boolean): Speller =>
        (call, spelling) => ({
            cpp: `bbl::ir::nullable_engine(${uiQueryElementCpp(
                domEngine(spelling),
                root === "document"
                    ? "{}"
                    : element(call.receiver, spelling, "A query's element"),
                selectors(call, spelling),
                closest,
            )})`,
            held: "value",
        });
    /** Every element a query matches under `root`, as an array of them boxed; in the receiver's known markup, its elements. */
    const queryAll =
        (root: "document" | "receiver"): Speller =>
        (call, spelling) => {
            const markup = spelling.markupQuery();
            if (markup?.query)
                return {
                    cpp: `bbl::ir::engine_array(${markupAmong(call, spelling, markup.nodes, markup.query, true)})`,
                    held: "value",
                };
            const found = markup?.nodes;
            return found
                ? {
                      cpp: `bbl::ir::engine_array(bbl::js::Array<bbl::UiElementHandle>{${found.map((node) => markupElement(call, spelling, node)).join(", ")}})`,
                      held: "value",
                  }
                : unmarkedQueryAll(root)(call, spelling);
        };
    const unmarkedQueryAll =
        (root: "document" | "receiver"): Speller =>
        (call, spelling) => ({
            cpp: `bbl::ir::engine_array(${uiQueryElementsCpp(
                domEngine(spelling),
                root === "document"
                    ? "{}"
                    : element(call.receiver, spelling, "A query's element"),
                selectors(call, spelling),
            )})`,
            held: "value",
        });
    return [
        ["document.querySelectorAll", queryAll("document")],
        ["Document.prototype.querySelectorAll", queryAll("document")],
        ["ParentNode.prototype.querySelectorAll", queryAll("receiver")],
        [
            "ChildNode.prototype.remove",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: uiRemoveCpp(
                        domEngine(spelling),
                        element(call.receiver, spelling, "A removed node"),
                    ),
                    held: "void",
                };
            },
        ],
        [
            "Node.prototype.removeChild",
            (call, spelling) => {
                const [child] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: uiRemoveChildCpp(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "removeChild's parent",
                        ),
                        element(child, spelling, "A removed child"),
                    ),
                    held: heldHandle("ui-element"),
                };
            },
        ],
        ["document.querySelector", query("document")],
        ["Document.prototype.querySelector", query("document")],
        ["ParentNode.prototype.querySelector", query("receiver")],
        ["Element.prototype.closest", query("receiver", true)],
        // A form's control by id or name (`lookUpFormItemsOnTheForm`
        // makes the form the receiver), or null.
        [
            FORM_NAMED_ITEM,
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ir::nullable_engine(bbl::ui_form_named_item(${domEngine(spelling)}, ${element(call.receiver, spelling, "A form")}, ${spelling.string(name!)}))`,
                    held: "value",
                };
            },
        ],
        [
            "Element.prototype.matches",
            (call, spelling) => ({
                cpp: uiMatchesElementCpp(
                    domEngine(spelling),
                    element(call.receiver, spelling, "A matched element"),
                    selectors(call, spelling),
                ),
                held: "boolean",
            }),
        ],
        ["document.createElement", createElement],
        ["Document.prototype.createElement", createElement],
        ["document.createElementNS", createElementNS],
        ["Document.prototype.createElementNS", createElementNS],
        ["document.getElementById", getElementById],
        ["Document.prototype.getElementById", getElementById],
        [
            "Node.prototype.appendChild",
            (call, spelling) => {
                const [child] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: uiAppendChildCpp(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "appendChild's parent",
                        ),
                        element(child, spelling, "An appended child"),
                    ),
                    held: heldHandle("ui-element"),
                };
            },
        ],
        [
            "HTMLSelectElement.prototype.add",
            (call, spelling) => {
                const [item] = plainArguments(call, spelling, 1, 2);
                return {
                    cpp: `static_cast<void>(${uiAppendChildCpp(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "HTMLSelectElement.add's select",
                        ),
                        element(item, spelling, "An added option"),
                    )})`,
                    held: "void",
                };
            },
        ],
        [
            "Option",
            (call, spelling) => {
                const [text, value, defaultSelected, selected] = plainArguments(
                    call,
                    spelling,
                    0,
                    4,
                );
                const textCpp = text ? spelling.string(text) : "std::string{}";
                const valueCpp = value
                    ? `std::optional<std::string>(${spelling.string(value)})`
                    : "std::nullopt";
                const defCpp = defaultSelected
                    ? spelling.convert(defaultSelected, "boolean")
                    : "false";
                const selCpp = selected
                    ? spelling.convert(selected, "boolean")
                    : "false";
                return {
                    cpp: `bbl::ui_create_option(${domEngine(spelling)}, ${textCpp}, ${valueCpp}, ${defCpp}, ${selCpp})`,
                    held: heldHandle("ui-element"),
                };
            },
        ],
        [
            "Event",
            (call, spelling) => {
                const [type] = plainArguments(call, spelling, 1, 2);
                return {
                    cpp: `[](const std::string& t) { static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"type"}); return bbl::ir::make_object(s, {bbl::ir::Value(t)}); }(${spelling.string(type!)})`,
                    held: "value",
                };
            },
        ],
        [
            "KeyboardEvent",
            (call, spelling) => {
                plainArguments(call, spelling, 1, 2);
                return {
                    cpp: "bbl::ir::make_literal()",
                    held: "value",
                };
            },
        ],
        [
            "EventTarget.prototype.dispatchEvent",
            (call, spelling) => {
                plainArguments(call, spelling, 1, 1);
                return {
                    cpp: "true",
                    held: "boolean",
                };
            },
        ],
        ["ParentNode.prototype.append", appendNodes(false)],
        ["ParentNode.prototype.replaceChildren", appendNodes(true)],
        [
            "ChildNode.prototype.after",
            (call, spelling) => {
                const target = element(
                    call.receiver,
                    spelling,
                    "ChildNode.after target",
                );
                const nodes = plainArguments(call, spelling, 0, 16).map((arg) =>
                    element(arg, spelling, "ChildNode.after node"),
                );
                return {
                    cpp: `bbl::ui_insert_siblings(${domEngine(spelling)}, ${target}, {${nodes.join(", ")}}, true)`,
                    held: "void",
                };
            },
        ],
        [
            "Element.prototype.insertAdjacentHTML",
            (call, spelling) => {
                const target = element(
                    call.receiver,
                    spelling,
                    "insertAdjacentHTML target",
                );
                const [, htmlArg] = plainArguments(call, spelling, 2, 2);
                const authored = spelling.authoredMarkup();
                if (!authored)
                    return spelling.refuse(
                        "insertAdjacentHTML requires lowered authored markup.",
                    );
                const body = authoredMarkupCpp(
                    domEngine(spelling),
                    target,
                    authored,
                    () => spelling.string(htmlArg!),
                    true,
                );
                return {
                    cpp: `[&]() { ${body} }()`,
                    held: "void",
                };
            },
        ],
        // A retained canvas's 2D context is its canvas (`canvas-2d.ts`).
        [
            "HTMLCanvasElement.prototype.getContext",
            (call, spelling) => {
                const [kind] = plainArguments(call, spelling, 1, 1);
                if (known(kind, spelling, "A canvas context's kind") !== "2d")
                    spelling.refuse(
                        "Retained native canvas only supports the '2d' context.",
                    );
                return {
                    cpp: element(call.receiver, spelling, "A canvas"),
                    held: heldHandle("ui-element"),
                };
            },
        ],
        // `new ImageData(rgba, width, height)`: its pixels (a
        // Uint8ClampedArray, as the constructor takes) and its size, an
        // object the program reads as the platform's.
        [
            "ImageData",
            (call, spelling) => {
                const [rgba, width, height] = plainArguments(
                    call,
                    spelling,
                    3,
                    3,
                );
                return {
                    cpp: `[&](bbl::ir::Value data, double width, double height) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"data", "width", "height"}); return bbl::ir::make_object(shape, {std::move(data), bbl::ir::Value(width), bbl::ir::Value(height)}); }(${spelling.convert(rgba!, "value")}, ${spelling.number(width!)}, ${spelling.number(height!)})`,
                    held: "value",
                };
            },
        ],
        // `drawImage(source, ...)` from a canvas or img element, at two,
        // four or eight coordinates (`ui_canvas_draw_image`).
        [
            "CanvasDrawImage.prototype.drawImage",
            (call, spelling) => {
                const [source, ...coordinates] = plainArguments(
                    call,
                    spelling,
                    3,
                    9,
                );
                if (![2, 4, 8].includes(coordinates.length))
                    spelling.refuse(
                        "drawImage takes (image, dx, dy), (image, dx, dy, dw, dh) or (image, sx, sy, sw, sh, dx, dy, dw, dh).",
                    );
                return {
                    cpp: `bbl::ui_canvas_draw_image(${domEngine(spelling)}, ${element(call.receiver, spelling, "A 2D context")}, ${element(source, spelling, "drawImage's canvas or img source")}, ${coordinates.map((each) => spelling.number(each)).join(", ")})`,
                    held: "void",
                };
            },
        ],
        // `putImageData(imageData, dx, dy)` over the image's pixels in place.
        [
            "CanvasImageData.prototype.putImageData",
            (call, spelling) => {
                const [image, dx, dy] = plainArguments(call, spelling, 3, 3);
                return {
                    cpp: `[&](const bbl::ir::Value image, double dx, double dy) { bbl::ir::PropertyCache data, width, height; bbl::ui_canvas_put_image_data(${domEngine(spelling)}, ${element(call.receiver, spelling, "A 2D context")}, bbl::ir::typed_array<bbl::js::ClampedByte>(bbl::ir::get(image, "data", data), "putImageData"), bbl::ir::to_number(bbl::ir::get(image, "width", width)), bbl::ir::to_number(bbl::ir::get(image, "height", height)), dx, dy); }(${spelling.convert(image!, "value")}, ${spelling.number(dx!)}, ${spelling.number(dy!)})`,
                    held: "void",
                };
            },
        ],
        ...[...CANVAS_2D_METHODS].map(
            ([name, { declaredBy }]): [string, Speller] => [
                `${declaredBy}.prototype.${name}`,
                (call, spelling) => {
                    const method = canvas2DMethod(name, call.arguments.length)!;
                    const args = plainArguments(
                        call,
                        spelling,
                        method.required,
                        method.parameters.length,
                    ).map((argument, index) =>
                        spelling.convert(argument, method.parameters[index]!),
                    );
                    return {
                        cpp: canvas2DCallCpp(
                            domEngine(spelling),
                            element(call.receiver, spelling, "A 2D context"),
                            method,
                            args,
                        ),
                        held: "void",
                    };
                },
            ],
        ),
        [
            "ParentNode.prototype.prepend",
            (call, spelling) => {
                if (call.arguments.some((argument) => argument.spread))
                    spelling.refuse(
                        "Prepend requires individual nodes or text; spread lists are supported by append and replaceChildren.",
                    );
                const parent = element(
                    call.receiver,
                    spelling,
                    "prepend's parent",
                );
                const native = domEngine(spelling);
                // Each node once, in order, then each before the child that
                // was first among the others.
                const nodes = plainArguments(
                    call,
                    spelling,
                    0,
                    Number.POSITIVE_INFINITY,
                ).map((node, index) =>
                    node.held === "string"
                        ? {
                              text: true,
                              name: `text_${index}`,
                              cpp: `const std::string text_${index} = ${node.cpp};`,
                          }
                        : {
                              text: false,
                              name: `node_${index}`,
                              cpp: `const bbl::UiElementHandle node_${index} = ${element(node, spelling, "A prepended node")};`,
                          },
                );
                const reference = uiFirstChildNodeCpp(
                    native,
                    "parent",
                    nodes.flatMap((node) => (node.text ? [] : [node.name])),
                );
                const inserted = nodes.map(
                    (node) =>
                        `static_cast<void>(${(node.text ? uiInsertTextCpp : uiInsertChildCpp)(native, "parent", node.name, "reference")});`,
                );
                return {
                    cpp: `[&](const bbl::UiElementHandle parent) { ${nodes.map((node) => node.cpp).join(" ")} const auto reference = ${reference}; ${inserted.join(" ")} }(${parent})`,
                    held: "void",
                };
            },
        ],
        // Web Animations stay outside the retained UI: an element's
        // animation is a no-op (the `substituted-ui-runtime` adaptation),
        // the state around it kept.
        [
            "Animatable.prototype.animate",
            (call, spelling) => {
                plainArguments(call, spelling, 2, 2);
                return { cpp: "static_cast<void>(0)", held: "void" };
            },
        ],
        // The canvas the engine draws to takes keyboard focus natively; a
        // retained UI element, a realm application's canvas included,
        // through the UI's focus (`focusVisible` not spelled yet).
        [
            "HTMLInputElement.prototype.setCustomValidity",
            (call, spelling) => {
                const [msg] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `static_cast<void>(${spelling.convert(msg!, "string")})`,
                    held: "void",
                };
            },
        ],
        [
            "HTMLOrSVGElement.prototype.focus",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 1);
                return {
                    cpp:
                        spelling.receiverInterface() === "HTMLCanvasElement" &&
                        !spelling.realm()
                            ? canvasFocusCpp(domEngine(spelling))
                            : uiFocusCpp(
                                  domEngine(spelling),
                                  element(
                                      call.receiver,
                                      spelling,
                                      "A focused element",
                                  ),
                              ),
                    held: "void",
                };
            },
        ],
        // An element's activation (`ui_click`): a link's or a file input's.
        [
            "HTMLElement.prototype.click",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: uiClickCpp(
                        domEngine(spelling),
                        element(call.receiver, spelling, "click's element"),
                    ),
                    held: "void",
                };
            },
        ],
        [
            "Element.prototype.hasAttribute",
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: uiHasAttributeCpp(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "hasAttribute's element",
                        ),
                        cppStringLiteral(
                            known(name, spelling, "An attribute's name"),
                        ),
                    ),
                    held: "boolean",
                };
            },
        ],
        [
            "Element.prototype.removeAttribute",
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ui_remove_attribute(${domEngine(spelling)}, ${element(call.receiver, spelling, "removeAttribute's element")}, ${spelling.string(name!)})`,
                    held: "void",
                };
            },
        ],
        [
            "Element.prototype.setAttribute",
            (call, spelling) => {
                const [name, value] = plainArguments(call, spelling, 2, 2);
                const attribute = known(name, spelling, "An attribute's name");
                // A style the reach lowered (its value known).
                const style =
                    attribute.toLowerCase() === "style"
                        ? spelling.styleAttribute()
                        : undefined;
                if (
                    style === undefined &&
                    UI_PROJECTED_ATTRIBUTES.has(attribute.toLowerCase())
                )
                    spelling.refuse(
                        `The attribute '${attribute}', which lowers by what is known of the element, is not spelled yet.`,
                    );
                return {
                    cpp: uiSetAttributeCpp(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "setAttribute's element",
                        ),
                        cppStringLiteral(attribute),
                        style === undefined
                            ? spelling.string(value!)
                            : cppStringLiteral(style),
                    ),
                    held: "void",
                };
            },
        ],
        [
            "CSSStyleDeclaration.prototype.setProperty",
            (call, spelling) => {
                const [name, value, priority] = plainArguments(
                    call,
                    spelling,
                    2,
                    3,
                );
                const known = (operand: IntrinsicOperand | undefined) => {
                    const constant = operand?.constant?.value;
                    return typeof constant === "string" ? constant : undefined;
                };
                // CSSOM matches the priority ASCII case-insensitively.
                const important =
                    priority !== undefined &&
                    known(priority)?.toLowerCase() === "important";
                if (
                    priority !== undefined &&
                    !important &&
                    known(priority) !== ""
                )
                    spelling.refuse(
                        "Native UI setProperty priority requires an empty string or 'important'.",
                    );
                const statements = uiStyleWrite({
                    audited: false,
                    engine: domEngine(spelling),
                    element: element(
                        call.receiver,
                        spelling,
                        "A style declaration's element",
                    ),
                    property: cssPropertyName(
                        known(name) ??
                            spelling.refuse(
                                "A style property's name is a string generation knows.",
                            ),
                    ),
                    known: known(value),
                    text: () =>
                        value!.held === "string"
                            ? value!.cpp
                            : spelling.refuse(
                                  "A style value not held as a string is not spelled yet.",
                              ),
                    important,
                    refused: (message) => spelling.refuse(message),
                });
                return { cpp: `[&]() { ${statements} }()`, held: "void" };
            },
        ],
        ...(
            [
                ["removeProperty", uiRemoveStylePropertyCpp],
                ["getPropertyValue", uiGetStylePropertyCpp],
            ] as const
        ).map(([method, spell]): [string, Speller] => [
            `CSSStyleDeclaration.prototype.${method}`,
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                const written = name?.constant?.value;
                const css = cssPropertyName(
                    typeof written === "string"
                        ? written
                        : spelling.refuse(
                              "A style property's name is a string generation knows.",
                          ),
                );
                const refusal = uiStyleSurfaceRefusal(
                    cssStylePropertyName(css),
                );
                if (refusal) spelling.refuse(refusal);
                return {
                    cpp: spell(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "A style declaration's element",
                        ),
                        cppStringLiteral(nativeUiStyleProperty(css)),
                    ),
                    held: "string",
                };
            },
        ]),
        ["DOMTokenList.prototype.add", classList("add")],
        ["DOMTokenList.prototype.remove", classList("remove")],
        ["DOMTokenList.prototype.toggle", classList("toggle")],
    ];
}

/** The document's roots (`document.body`), each its native document part. */
export const IR_DOCUMENT_ROOTS: ReadonlyMap<string, "Html" | "Head" | "Body"> =
    new Map([
        ["document.documentElement", "Html"],
        ["document.head", "Head"],
        ["document.body", "Body"],
    ]);

/**
 * The library globals read as values: the program's engine's document
 * roots (`IR_DOCUMENT_ROOTS`), each a retained UI element, spelled on the
 * engine where it is read (`IntrinsicSpelling.engine`), document visibility
 * on the program's engine (`documentVisibilityCpp`), a navigating page's
 * location (`IntrinsicSpelling.runtimeLocation`), and others.
 */
export const IR_GLOBAL_VALUES: ReadonlyMap<
    string,
    (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined
> = new Map<
    string,
    (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined
>([
    ...[...IR_DOCUMENT_ROOTS].map(
        ([name, part]): [
            string,
            (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined,
        ] => [
            name,
            (spelling) => ({
                cpp: uiDocumentRootCpp(domEngine(spelling), part),
                held: heldHandle("ui-element"),
            }),
        ],
    ),
    // A worker module's global, its messaging target
    // (`bbl::ir::WorkerGlobal`).
    [
        "self",
        (spelling) =>
            spelling.workerModule()
                ? {
                      cpp: "bbl::ir::box_engine(bbl::ir::WorkerGlobal{})",
                      held: "value",
                  }
                : spelling.refuse(
                      "self outside a worker module is not spelled yet.",
                  ),
    ],
    // The focused element (`ui_active_element`).
    [
        "document.activeElement",
        (spelling) => ({
            cpp: `bbl::ui_active_element(${domEngine(spelling)})`,
            held: heldHandle("ui-element"),
        }),
    ],
    // The document's visibility, on the program's engine (`documentVisibilityCpp`).
    ...(["hidden", "visibilityState"] as const).map(
        (
            property,
        ): [
            string,
            (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined,
        ] => [
            `document.${property}`,
            (spelling) => {
                const engine = spelling.programEngine();
                return engine
                    ? {
                          cpp: documentVisibilityCpp(
                              `${engine}.document_hidden`,
                              property,
                          ),
                          held: property === "hidden" ? "boolean" : "string",
                      }
                    : undefined;
            },
        ],
    ),
    // A navigating page's location, read at run time.
    ...(["search", "href"] as const).map(
        (
            property,
        ): [
            string,
            (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined,
        ] => [
            `location.${property}`,
            (spelling) => {
                const location = spelling.runtimeLocation();
                return location
                    ? { cpp: location[property], held: "string" }
                    : undefined;
            },
        ],
    ),
    [
        "performance.timeOrigin",
        () => ({ cpp: PERFORMANCE_TIME_ORIGIN_CPP, held: "number" }),
    ],
    ["crypto.subtle", () => ({ cpp: "bbl::ir::Value()", held: "value" })],
    // `fetch` as a function value: the platform's whole fetch, its
    // input's URL and its init's signal and headers read at run
    // time (`bbl::ir::fetch_function_value`).
    [
        "fetch",
        (spelling) => {
            if (!spelling.realm())
                spelling.refuse(
                    "fetch read as a value outside an application realm is not spelled yet.",
                );
            return {
                cpp: "bbl::ir::fetch_function_value()",
                held: "value",
            };
        },
    ],
    ...(["innerWidth", "innerHeight"] as const).map(
        (
            name,
        ): [
            string,
            (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined,
        ] => [
            name,
            (spelling) => ({
                cpp: windowViewportSizeCpp(
                    name === "innerWidth" ? "width" : "height",
                    spelling.realm()
                        ? undefined
                        : (spelling.engine() ??
                              spelling.refuse(
                                  "A window size in a program without its engine is not spelled yet.",
                              )),
                ),
                held: "number",
            }),
        ],
    ),
]);

/**
 * The listener family an element's listener for `type` joins: a named one,
 * an element's load and error being its resource's, and its resize none.
 */
function elementListenerFamily(
    type: string,
):
    | Exclude<ReturnType<typeof domListenerFamily>, "custom" | undefined>
    | undefined {
    const named = domListenerFamily(type);
    return named &&
        named !== "custom" &&
        !["load", "error", "resize"].includes(type)
        ? named
        : undefined;
}

/**
 * The listeners whose event a record serves (`eventReadingListener`): a
 * program function of one parameter, used only as the listener of an
 * element's or the window's record-family (`isRecordEventFamily`)
 * `addEventListener` or `removeEventListener` (the literal the call
 * creates, or a local or field whose every read is one), its use reading
 * members and calling methods during its call, not async where it calls
 * one. The calls of its methods on its parameter (`EventParameterUse.methodCalls`).
 */
export function servedEventMethodCalls(
    program: EventProgram,
    listenerFunction: (expression: IrExpression) => IrFunction | undefined,
): Set<ts.Node> {
    const listenerArguments = new Set<IrExpression>();
    // The fields listener arguments read, whose other reads may call them.
    const listenerFields = new Set<string>();
    const recordListeners = new Set<IrFunction>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic"
            )
                return;
            const name = expression.callee.name;
            const familyOf = ELEMENT_LISTENER_CHANGES.has(name)
                ? elementListenerFamily
                : WINDOW_LISTENER_NAMES.has(name)
                  ? windowDomListenerFamily
                  : undefined;
            const [type, listener] = expression.arguments;
            if (!familyOf || !listener || listener.spread) return;
            const held = unview(listener.value);
            listenerArguments.add(held);
            if (held.kind === "property") listenerFields.add(held.name);
            const read = type && unview(type.value);
            const called = listenerFunction(listener.value);
            const family =
                read?.kind === "constant" && typeof read.value === "string"
                    ? familyOf(read.value)
                    : undefined;
            if (called && family && isRecordEventFamily(family))
                recordListeners.add(called);
        });
    // The stores of a listener field (`this.onKey = (e) => {...}`), which
    // make its closure, not read it.
    const stores = new Set<object>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "assign") stores.add(expression.target);
        });
    const served = new Set<ts.Node>();
    for (const listener of recordListeners) {
        const use = eventParameterUse(listener, program);
        if (!use || (use.async && use.methods.length > 0)) continue;
        // Used nowhere but as a listener: no call by name, every read of a
        // local or field holding it a listener argument, no method call of
        // the name of a field holding it.
        const fields = new Set(
            [...listenerArguments].flatMap((argument) =>
                argument.kind === "property" &&
                listenerFunction(argument) === listener
                    ? [argument.name]
                    : [],
            ),
        );
        let elsewhere = false;
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "call" &&
                    ((expression.callee.kind === "function" &&
                        expression.callee.function === listener) ||
                        (expression.callee.kind === "method" &&
                            fields.has(expression.callee.name)))
                )
                    elsewhere = true;
                if (
                    (expression.kind === "local" ||
                        (expression.kind === "property" &&
                            listenerFields.has(expression.name))) &&
                    !listenerArguments.has(expression) &&
                    !stores.has(expression) &&
                    listenerFunction(expression) === listener
                )
                    elsewhere = true;
            });
        if (!elsewhere) for (const node of use.methodCalls) served.add(node);
    }
    return served;
}

/**
 * A media query list's `change` listener (`matchMedia`'s), added or
 * removed by the program function's identity, called with no argument.
 */
function mediaQueryListener(
    call: IntrinsicCall,
    name: string,
    removing: boolean,
    spelling: IntrinsicSpelling,
): SpelledIntrinsic {
    const [, listener] = call.arguments;
    if (
        name !== "change" ||
        call.arguments.length !== 2 ||
        (!removing && listener!.functionParameters !== 0)
    )
        spelling.refuse(
            "A media query list's listener other than a 'change' one of a program function declaring no parameter is not spelled yet.",
        );
    const query = spelling.convert(
        call.receiver!,
        heldHandle("worker-media-query"),
    );
    const fn = spelling.convert(listener!, "value");
    return {
        cpp: removing
            ? `${query}->remove_change_listener(bbl::ir::listener_identity(${fn}))`
            : `[&](const bbl::ir::Value& listener) { ${query}->add_change_listener(bbl::ir::listener_identity(listener), bbl::ir::void_callback(listener)); }(${fn})`,
        held: "void",
    };
}

/** The element listener changes a listener record may serve. */
const ELEMENT_LISTENER_CHANGES: ReadonlySet<string> = new Set([
    "EventTarget.prototype.addEventListener",
    "EventTarget.prototype.removeEventListener",
]);

/**
 * `element.addEventListener(type, listener)` and `removeEventListener` on a
 * retained element, through the DOM listener families (`dom-listeners.ts`): a type an element's family dispatches, generation
 * knowing it, options it knows (`knownListenerOptions`), and a program
 * function, its identity the
 * function's (one the call creates, or one a local holds). An added one
 * declares no parameter: the event it is called with is not passed to it.
 */
function domListenerRows(): [string, Speller][] {
    const listen =
        (removing: boolean): Speller =>
        (call, spelling) => {
            const [type, listener, options] = plainArguments(
                call,
                spelling,
                2,
                3,
            );
            const known = type?.constant?.value;
            if (typeof known !== "string") {
                const iface = spelling.receiverInterface();
                if (
                    iface === "MediaQueryList" ||
                    iface === "Worker" ||
                    iface === "AbortSignal"
                )
                    spelling.refuse(
                        "A DOM listener's type is a string generation knows.",
                    );
                const surface = spelling.surfaceCanvasEngine();
                const target = surface
                    ? undefined
                    : element(
                          call.receiver,
                          spelling,
                          "A DOM listener's target",
                      );
                const engineCpp = surface ?? domEngine(spelling);
                const targetCpp = surface
                    ? "bbl::DomEventTarget::canvas()"
                    : "bbl::DomEventTarget::node(element.value)";
                const callbackPtr = listenerCallback(
                    "pointer",
                    listener,
                    removing,
                    spelling,
                );
                const callbackKey = listenerCallback(
                    "keyboard",
                    listener,
                    removing,
                    spelling,
                );
                const changePtr = domListenerChangeCpp(
                    engineCpp,
                    targetCpp,
                    "event_type",
                    "pointer",
                    removing,
                    callbackPtr,
                    (passive) =>
                        knownListenerOptions(
                            options,
                            passive,
                            (message) => spelling.refuse(message),
                            spelling,
                        ),
                    true,
                );
                const changeKey = domListenerChangeCpp(
                    engineCpp,
                    targetCpp,
                    "event_type",
                    "keyboard",
                    removing,
                    callbackKey,
                    (passive) =>
                        knownListenerOptions(
                            options,
                            passive,
                            (message) => spelling.refuse(message),
                            spelling,
                        ),
                    true,
                );
                const addExpr = `if (event_type == "keydown" || event_type == "keyup") { static_cast<void>(${changeKey.add}); } else { static_cast<void>(${changePtr.add}); }`;
                const removeExpr = `if (event_type == "keydown" || event_type == "keyup") { static_cast<void>(${changeKey.remove}); } else { static_cast<void>(${changePtr.remove}); }`;
                const body =
                    !removing && listenerHasSignal(options, spelling)
                        ? `bbl::ir::with_abort_signal(${spelling.convert(options!, "value")}, [&] { ${addExpr} }, [=, &engine = ${engineCpp}] { ${removeExpr} })`
                        : addExpr;
                const typeCpp = spelling.convert(type!, "string");
                return {
                    cpp: target
                        ? `[&](const bbl::UiElementHandle element, const std::string event_type, const bbl::ir::Value listener) { ${body}; }(${target}, ${typeCpp}, ${spelling.convert(listener!, "value")})`
                        : `[&](const std::string event_type, const bbl::ir::Value listener) { ${body}; }(${typeCpp}, ${spelling.convert(listener!, "value")})`,
                    held: "void",
                };
            }
            const name = known;
            if (spelling.receiverInterface() === "MediaQueryList")
                return mediaQueryListener(call, name, removing, spelling);
            // A Worker's, or the worker global's, message or error listener.
            if (spelling.receiverInterface() === "Worker")
                return workerListener(call, name, removing, spelling);
            // An abort listener (`abort_signal_add_listener`).
            if (spelling.receiverInterface() === "AbortSignal")
                return {
                    cpp: `bbl::ir::abort_signal_${removing ? "remove" : "add"}_listener(${[
                        receiver(call, spelling, "value"),
                        spelling.convert(type!, "value"),
                        spelling.convert(listener!, "value"),
                        optionalValue(spelling, options),
                    ].join(", ")})`,
                    held: "value",
                };
            const family =
                elementListenerFamily(name) ??
                spelling.refuse(
                    `A DOM listener for '${name}' on an element is not spelled yet.`,
                );
            const callback = listenerCallback(
                family,
                listener,
                removing,
                spelling,
            );
            // The engine's surface canvas outside a realm: the engine's own
            // canvas target.
            const surface = spelling.surfaceCanvasEngine();
            const target = surface
                ? undefined
                : element(call.receiver, spelling, "A DOM listener's target");
            const change = domListenerChangeCpp(
                surface ?? domEngine(spelling),
                surface
                    ? "bbl::DomEventTarget::canvas()"
                    : "bbl::DomEventTarget::node(element.value)",
                name,
                family,
                removing,
                callback,
                (passive) =>
                    knownListenerOptions(
                        options,
                        passive,
                        (message) => spelling.refuse(message),
                        spelling,
                    ),
            );
            // The element and the listener evaluate once, in order.
            const body =
                !removing && listenerHasSignal(options, spelling)
                    ? `bbl::ir::with_abort_signal(${spelling.convert(options!, "value")}, [&] { static_cast<void>(${change.add}); }, [=, &engine = ${surface ?? domEngine(spelling)}] { static_cast<void>(${change.remove}); })`
                    : `static_cast<void>(${change.add})`;
            return {
                cpp: target
                    ? `[&](const bbl::UiElementHandle element, const bbl::ir::Value listener) { ${body}; }(${target}, ${spelling.convert(listener!, "value")})`
                    : `[&](const bbl::ir::Value listener) { ${body}; }(${spelling.convert(listener!, "value")})`,
                held: "void",
            };
        };
    // A method of the event record a reading listener received
    // (`eventReadingListener`), during its dispatch.
    const method =
        (name: string): Speller =>
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            if (!spelling.servedEventMethod())
                spelling.refuse(
                    `An event's ${name} other than one a pointer or keyboard listener reading it calls on it during its dispatch is not spelled yet.`,
                );
            const event =
                call.receiver ??
                spelling.refuse(
                    `Event.${name} without its event is not spelled.`,
                );
            return {
                cpp: `bbl::ir::call_event_method(${spelling.convert(event, "value")}, ${cppStringLiteral(name)})`,
                held: "void",
            };
        };
    // A pointer capture on a retained element (`POINTER_CAPTURE_OPERATIONS`),
    // the element evaluated before the id.
    const capture =
        (name: string, operation: string): Speller =>
        (call, spelling) => {
            const [id] = plainArguments(call, spelling, 1, 1);
            const target = element(
                call.receiver,
                spelling,
                "A pointer capture's target",
            );
            const engine = domEngine(spelling);
            return {
                cpp: `[&](const bbl::UiElementHandle element) { return ${operation}(bbl::dom_target_value(${engine}, bbl::DomEventTarget::node(element.value)), ${spelling.convert(id!, "number")}); }(${target})`,
                held: name === "hasPointerCapture" ? "boolean" : "void",
            };
        };
    return [
        ["EventTarget.prototype.addEventListener", listen(false)],
        ["EventTarget.prototype.removeEventListener", listen(true)],
        ...[...POINTER_CAPTURE_OPERATIONS].map(
            ([api, operation]): [string, Speller] => {
                const name = api.slice("Element.".length);
                return [`Element.prototype.${name}`, capture(name, operation)];
            },
        ),
        ...[...DOM_EVENT_METHODS.keys()].map((name): [string, Speller] => [
            `Event.prototype.${name}`,
            method(name),
        ]),
    ];
}

/**
 * A `message` listener of a Worker, or of the worker global a worker
 * module holds as one (`self`), or a Worker's `error` listener: the
 * program function called with the event (`bbl::ir::add_message_listener`).
 * A removal, options or another type refuse.
 */
function workerListener(
    call: IntrinsicCall,
    name: string,
    removing: boolean,
    spelling: IntrinsicSpelling,
): SpelledIntrinsic {
    const [, listener, options] = call.arguments;
    if (removing || options)
        spelling.refuse(
            "A Worker listener removed or added with options is not spelled yet.",
        );
    const target = receiver(call, spelling, "value");
    const callback = spelling.convert(listener!, "value");
    if (name === "message")
        return {
            cpp: `bbl::ir::add_message_listener(${target}, ${callback})`,
            held: "void",
        };
    if (name === "error" && !spelling.workerModule())
        return {
            cpp: `bbl::ir::add_worker_error_listener(${target}, ${callback})`,
            held: "void",
        };
    return spelling.refuse(
        `A Worker listener for '${name}' is not spelled yet.`,
    );
}

/**
 * The dedicated workers (`ir_worker.hpp`): `new Worker` of a module the
 * application compiles (`IntrinsicSpelling.workerEntry`), its and the
 * worker global's `postMessage` of a structured clone, a canvas's control
 * transferred to an OffscreenCanvas.
 */
function workerRows(): [string, Speller][] {
    return [
        [
            "Worker",
            (call, spelling) => {
                const entry = spelling.workerEntry();
                if (!call.construct || entry === undefined)
                    spelling.refuse(
                        "A Worker other than new Worker(new URL(path, import.meta.url), { type: 'module' }) in a worker application is not spelled.",
                    );
                return {
                    cpp: `bbl::ir::create_worker(&${entry})`,
                    held: "value",
                };
            },
        ],
        [
            "Worker.prototype.postMessage",
            (call, spelling) => {
                const [message, transfer] = plainArguments(
                    call,
                    spelling,
                    1,
                    2,
                );
                return {
                    cpp: `bbl::ir::post_message(${receiver(call, spelling, "value")}, ${spelling.convert(message!, "value")}, ${optionalValue(spelling, transfer)})`,
                    held: "void",
                };
            },
        ],
        [
            "HTMLCanvasElement.prototype.transferControlToOffscreen",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ir::transfer_control_to_offscreen(${receiver(call, spelling, heldHandle("ui-element"))})`,
                    held: "value",
                };
            },
        ],
    ];
}

/**
 * The native callback of a DOM listener of `family` (`listener`, held as
 * a value): a program function declaring no parameter, or a reading
 * listener of its event (`eventReadingListener`); a removal's identity.
 */
function listenerCallback(
    family: Exclude<DomListenerFamily, "custom">,
    listener: IntrinsicOperand | undefined,
    removing: boolean,
    spelling: IntrinsicSpelling,
): string {
    if (
        removing
            ? listener?.functionParameters === undefined
            : listener?.functionParameters !== 0 &&
              listener?.functionParameters !== 1
    )
        spelling.refuse(
            removing
                ? "A DOM listener removed other than a program function is not spelled yet."
                : "A DOM listener other than a program function declaring at most its event is not spelled yet.",
        );
    return removing || listener?.functionParameters === 0
        ? `bbl::ir::event_listener<std::remove_cvref_t<${domListenerEventCpp(family)}>>(listener)`
        : eventReadingListener(
              family,
              listener?.eventUse ??
                  (isRecordEventFamily(family) && listener?.passesEvent?.()
                      ? passedEventUse(family)
                      : spelling.refuse(
                            "A DOM listener doing other than reading members of its event and calling its methods is not spelled yet.",
                        )),
              spelling.engine(),
              (message) => spelling.refuse(message),
          );
}

/**
 * The family of a window listener for `type` spelled as a DOM listener on
 * the window (`DomEventTarget::window()`,
 * `windowListenerFamily`): a named one reaching no feature beyond
 * `input:dom`.
 */
function windowDomListenerFamily(
    type: string,
): Exclude<DomListenerFamily, "custom"> | undefined {
    const family = windowListenerFamily(type);
    return family === "custom" ? undefined : family;
}

/**
 * A listener's options as the DOM flattens them (`listenerOptions`), known
 * at generation: absent; a boolean, its capture; or an options literal, its
 * capture, once and passive (each a boolean or undefined), passive
 * undefined taking `passiveDefault`. A removal reads its capture alone. A
 * signal is never known at generation: options carrying one refuse.
 */
function knownListenerOptions(
    options: IntrinsicOperand | undefined,
    passiveDefault: string,
    refuse: (message: string) => never,
    spelling?: IntrinsicSpelling,
): { capture: string; once: string; passive: string } {
    const flags = { capture: "false", once: "false", passive: passiveDefault };
    if (!options) return flags;
    const constant = options.constant?.value;
    if (typeof constant === "boolean")
        return { ...flags, capture: String(constant) };
    const known = options.known;
    if (known !== undefined && !Array.isArray(known)) {
        const member = (name: string): GenerationValue => {
            const value = recordMember(known, name);
            return value === UNKNOWN_AT_GENERATION ? undefined : value;
        };
        for (const flag of ["capture", "once", "passive"] as const) {
            const value = member(flag);
            if (typeof value === "boolean") flags[flag] = String(value);
            else if (value !== undefined)
                refuse(`A DOM listener's ${flag} option is a boolean.`);
        }
        return flags;
    }
    const raw = spelling?.argument(2);
    const obj = raw && unview(raw);
    if (obj?.kind === "object") {
        for (let i = 0; i < obj.layout.fields.length; i++) {
            const name = obj.layout.fields[i]!.name;
            if (name === "signal") continue;
            if (name !== "capture" && name !== "once" && name !== "passive")
                refuse(
                    "A DOM listener's options other than a boolean or an options literal generation knows are not spelled yet.",
                );
            const val = generationValue(obj.fields[i]!);
            if (typeof val === "boolean") flags[name] = String(val);
            else if (val === UNKNOWN_AT_GENERATION)
                refuse(
                    "A DOM listener's options other than a boolean or an options literal generation knows are not spelled yet.",
                );
            else if (val !== undefined)
                refuse(`A DOM listener's ${name} option is a boolean.`);
        }
        return flags;
    }
    refuse(
        "A DOM listener's options other than a boolean or an options literal generation knows are not spelled yet.",
    );
}

/** True when a DOM listener's options object declares a `signal` property. */
function listenerHasSignal(
    options: IntrinsicOperand | undefined,
    spelling: IntrinsicSpelling,
): boolean {
    if (!options) return false;
    if (options.known !== undefined && !Array.isArray(options.known)) {
        const value = recordMember(options.known, "signal");
        return value !== undefined && value !== UNKNOWN_AT_GENERATION;
    }
    const raw = spelling.argument(2);
    const obj = raw && unview(raw);
    return (
        obj?.kind === "object" &&
        obj.layout.fields.some((field) => field.name === "signal")
    );
}

/**
 * A pointer or keyboard listener reading its event: called with its record
 * (`eventRecordCpp`); an async listener calls no method of it, as it may
 * call after the dispatch.
 */
function eventReadingListener(
    family: string,
    use: EventParameterUse,
    engine: string | undefined,
    refuse: (message: string) => never,
): string {
    if (!isRecordEventFamily(family))
        return refuse(
            `A ${family} listener reading its event is not spelled yet.`,
        );
    if (use.async && use.methods.length > 0)
        refuse(
            "An async DOM listener calling its event's methods, which may run after the dispatch, is not spelled yet.",
        );
    return `bbl::ir::event_reading_listener<${recordEventCpp(family)}>(listener, ${eventRecordCpp(family, use, `A ${family} listener`, refuse, engine)})`;
}

/**
 * A DOM listener's addition or removal on the program's engine at
 * `target` (a `bbl::DomEventTarget`), for `name` events of `family`, its
 * listener the C++ value `listener`; `flags` takes the target's passive
 * default. A removal reads the capture flag alone.
 */
function domListenerChangeCpp(
    engine: string,
    target: string,
    name: string,
    family: DomListenerFamily,
    removing: boolean,
    callback: string,
    flags: (passiveDefault: string) => {
        capture: string;
        once: string;
        passive: string;
    },
    rawNameExpr = false,
): { readonly add: string; readonly remove: string } {
    const prefix = `${engine}, ${target}, ${rawNameExpr ? name : cppStringLiteral(name)}`;
    const identity = "bbl::ir::listener_identity(listener)";
    const chosen = flags(`bbl::dom_listener_passive_default(${prefix})`);
    const off = domListenerOffCpp(family, prefix, identity, chosen.capture);
    const on = domListenerOnCpp(family, prefix, identity, callback, chosen);
    return { add: removing ? off : on, remove: off };
}

/**
 * A listener of a named DOM family on the window or the document
 * (`windowDomListenerFamily`), added or removed as an element's is;
 * undefined for another type.
 */
function domTargetChange(
    call: Parameters<Speller>[0],
    spelling: IntrinsicSpelling,
    removing: boolean,
    target: "window" | "document",
): ReturnType<Speller> | undefined {
    const named = call.arguments[0]?.constant?.value;
    const domFamily =
        typeof named === "string" ? windowDomListenerFamily(named) : undefined;
    if (!domFamily) return undefined;
    const [, listener, options] = plainArguments(call, spelling, 2, 3);
    const engine = domEngine(spelling);
    // A removal's listener is a program function too, its identity.
    const callback = listenerCallback(domFamily, listener, removing, spelling);
    const change = domListenerChangeCpp(
        engine,
        `bbl::DomEventTarget::${target}()`,
        named as string,
        domFamily,
        removing,
        callback,
        (passive) =>
            knownListenerOptions(
                options,
                passive,
                (message) => spelling.refuse(message),
                spelling,
            ),
    );
    const body =
        !removing && listenerHasSignal(options, spelling)
            ? `bbl::ir::with_abort_signal(${spelling.convert(options!, "value")}, [&] { static_cast<void>(${change.add}); }, [=] { static_cast<void>(${change.remove}); })`
            : `static_cast<void>(${change.add})`;
    return {
        cpp: `[&](const bbl::ir::Value listener) { ${body}; }(${spelling.convert(listener!, "value")})`,
        held: "void",
    };
}

/**
 * `window.addEventListener(type, listener)`: a listener of a named DOM
 * family (`windowDomListenerFamily`) on the window, on the program's
 * engine, as an element's is; in an application realm, the window's error
 * and rejection reports (`window_on_application_error`) and its custom
 * events (`on_dom_custom`), each listener a function the call creates,
 * called with its event as a record (`application_error_value`,
 * `custom_event_value`).
 */
function windowListenerRows(): [string, Speller][] {
    const domChange = (
        call: Parameters<Speller>[0],
        spelling: IntrinsicSpelling,
        removing: boolean,
    ) => domTargetChange(call, spelling, removing, "window");
    const remove: Speller = (call, spelling) => {
        const dom = domChange(call, spelling, true);
        if (dom) return dom;
        const known = call.arguments[0]?.constant?.value;
        if (known === "pagehide" || known === "pageshow") {
            const [, listener, options] = plainArguments(call, spelling, 2, 3);
            return {
                cpp: `(static_cast<void>(${spelling.convert(listener!, "value")})${options ? `, static_cast<void>(${spelling.convert(options, "value")})` : ""})`,
                held: "void",
            };
        }
        return spelling.refuse(
            "A window listener's removal other than of a DOM listener family's is not spelled yet.",
        );
    };
    const add: Speller = (call, spelling) => {
        const dom = domChange(call, spelling, false);
        if (dom) return dom;
        const firstKnown = call.arguments[0]?.constant?.value;
        if (firstKnown === "pagehide" || firstKnown === "pageshow") {
            const [, listener, options] = plainArguments(call, spelling, 2, 3);
            return {
                cpp: `(static_cast<void>(${spelling.convert(listener!, "value")})${options ? `, static_cast<void>(${spelling.convert(options, "value")})` : ""})`,
                held: "void",
            };
        }
        if (
            call.arguments.length !== 2 ||
            call.arguments.some((argument) => argument.spread)
        )
            spelling.refuse(
                "A window listener with options is not spelled yet.",
            );
        const [type, listener] = call.arguments as [
            IntrinsicOperand,
            IntrinsicOperand,
        ];
        const known = type.constant?.value;
        const name =
            typeof known === "string"
                ? known
                : spelling.refuse(
                      "A window listener's type is a string generation knows.",
                  );
        if (!spelling.realm())
            spelling.refuse(
                "A window listener outside an application realm is not spelled yet.",
            );
        if (
            listener.closureParameters === undefined ||
            listener.closureParameters > 1
        )
            spelling.refuse(
                "A window listener other than a function the call creates, declaring at most its event, is not spelled yet.",
            );
        const engine = domEngine(spelling);
        const identity = "bbl::ir::listener_identity(listener)";
        let addition: string;
        if (name === "error" || name === "unhandledrejection") {
            const rejection = name === "unhandledrejection";
            addition = `bbl::pal::window_on_application_error(${rejection}, ${identity}, bbl::ir::application_error_listener<bbl::pal::ApplicationErrorEvent>(listener, ${rejection}), false)`;
        } else if (domListenerFamily(name) === "custom")
            addition = customListenerChangeCpp(engine, "window", name, false);
        else
            return spelling.refuse(
                `A window listener for '${name}' is not spelled yet.`,
            );
        return {
            cpp: `[&](const bbl::ir::Value listener) { static_cast<void>(${addition}); }(${spelling.convert(listener, "value")})`,
            held: "void",
        };
    };
    return [
        ["addEventListener", add],
        ["removeEventListener", remove],
    ];
}

/**
 * A custom event listener of the window or the document held as
 * `listener` (`on_dom_custom`), called with its event as a record
 * (`custom_event_value`), or its removal by the listener's identity.
 */
function customListenerChangeCpp(
    engine: string,
    target: "window" | "document",
    name: string,
    removing: boolean,
): string {
    return domListenerChangeCpp(
        engine,
        `bbl::DomEventTarget::${target}()`,
        name,
        "custom",
        removing,
        "bbl::ir::custom_event_listener<bbl::PlatformCustomEvent>(listener)",
        (passive) => ({ capture: "false", once: "false", passive }),
    ).add;
}

/**
 * `document.addEventListener("visibilitychange", listener)` and its
 * removal: the engine's document visibility (`on_visibility_change`), the
 * listener a program function
 * declaring no parameter; a custom event's, a program function declaring
 * at most its event (`customListenerChangeCpp`).
 */
function documentListenerRows(): [string, Speller][] {
    const change =
        (removing: boolean): Speller =>
        (call, spelling) => {
            const dom = domTargetChange(call, spelling, removing, "document");
            if (dom) return dom;
            const [type, listener, options] = plainArguments(
                call,
                spelling,
                2,
                3,
            );
            const name = type?.constant?.value;
            if (
                typeof name === "string" &&
                domListenerFamily(name) === "custom"
            ) {
                const parameters =
                    listener?.closureParameters ?? listener?.functionParameters;
                if (parameters === undefined || parameters > 1)
                    spelling.refuse(
                        "A document custom event listener other than a program function declaring at most its event is not spelled yet.",
                    );
                const engine = domEngine(spelling);
                return {
                    cpp: `[&](const bbl::ir::Value listener) { static_cast<void>(${customListenerChangeCpp(engine, "document", name, removing)}); }(${spelling.convert(listener!, "value")})`,
                    held: "void",
                };
            }
            // The document's visibility is its own engine's; the pointer
            // lock the engine the program creates holds.
            const channel =
                name === "visibilitychange"
                    ? {
                          engine: spelling.engine(),
                          name: "visibility_change",
                          callback:
                              "bbl::js::Callback<void(bool)>(bbl::ir::ProgramCallback<bool>{listener})",
                      }
                    : name === "pointerlockchange"
                      ? {
                            engine: spelling.programEngine(),
                            name: "pointer_lock_change",
                            callback:
                                "bbl::js::Callback<void()>(bbl::ir::ProgramCallback<>{listener})",
                        }
                      : spelling.refuse(
                            `A document listener for '${String(name)}' is not spelled yet.`,
                        );
            if (listener?.functionParameters !== 0)
                spelling.refuse(
                    "A document listener other than a program function declaring no parameter is not spelled yet.",
                );
            const engine =
                channel.engine ??
                spelling.refuse(
                    "A DOM operation in a program without its engine is not spelled yet.",
                );
            const identity = "bbl::ir::listener_identity(listener)";
            const off = `bbl::off_${channel.name}(${engine}, ${identity})`;
            const on = `bbl::on_${channel.name}(${engine}, ${identity}, ${channel.callback})`;
            const body =
                !removing && listenerHasSignal(options, spelling)
                    ? `bbl::ir::with_abort_signal(${spelling.convert(options!, "value")}, [&] { ${on}; }, [=] { ${off}; })`
                    : removing
                      ? off
                      : on;
            return {
                cpp: `[&](const bbl::ir::Value listener) { ${body}; }(${spelling.convert(listener!, "value")})`,
                held: "void",
            };
        };
    // The pointer lock of the engine the program creates, on its canvas.
    const pointerLock =
        (operation: "request" | "exit"): Speller =>
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            if (operation === "request" && !spelling.engineCanvasReceiver())
                spelling.refuse(
                    "A pointer lock requested on a canvas other than the engine's is not spelled yet.",
                );
            const engine =
                spelling.programEngine() ??
                spelling.refuse(
                    "A pointer lock in a program without its engine is not spelled yet.",
                );
            return {
                cpp: `bbl::${operation}_pointer_lock(${engine})`,
                held: "void",
            };
        };
    return [
        ["document.addEventListener", change(false)],
        ["document.removeEventListener", change(true)],
        ["Element.prototype.requestPointerLock", pointerLock("request")],
        ["document.exitPointerLock", pointerLock("exit")],
    ];
}

/**
 * `Object.defineProperty(globalThis, name, { get, configurable })` in an
 * application realm: a host accessor (`devicePixelRatio`) the getter
 * answers (`defineHostAccessor`); the descriptor a literal of a getter and a known `configurable`.
 */
function hostAccessorRows(): [string, Speller][] {
    return [
        [
            GLOBAL_DEFINE_PROPERTY,
            (call, spelling) => {
                const [key, descriptor] = plainArguments(call, spelling, 2, 2);
                const literal = spelling.argument(1);
                const fields = literal && unview(literal);
                const name = key?.constant?.value;
                if (!spelling.realm() || typeof name !== "string")
                    return spelling.refuse(
                        "Object.defineProperty other than a host accessor of an application realm's global object is not spelled yet.",
                    );
                const refusal = globalDefinitionRefusal(name);
                if (refusal)
                    spelling.refuse(`Object.defineProperty ${refusal}`);
                const names =
                    fields?.kind === "object"
                        ? fields.layout.fields.map((field) => field.name)
                        : [];
                const configurable =
                    fields?.kind === "object"
                        ? fields.fields[names.indexOf("configurable")]
                        : undefined;
                const known = configurable && generationValue(configurable);
                const getter =
                    fields?.kind === "object"
                        ? fields.fields[names.indexOf("get")]
                        : undefined;
                if (
                    !getter ||
                    unview(getter).kind !== "closure" ||
                    names.some(
                        (each) => each !== "get" && each !== "configurable",
                    ) ||
                    (configurable !== undefined && typeof known !== "boolean")
                )
                    spelling.refuse(
                        `Object.defineProperty defines the global ${name} only with a getter and a known configurable.`,
                    );
                return {
                    cpp: `[&](const bbl::ir::Value descriptor) { bbl::ir::PropertyCache getter; ${defineHostAccessor(name, 'bbl::ir::number_callback(bbl::ir::get(descriptor, "get", getter))', known === true)} }(${spelling.convert(descriptor!, "value")})`,
                    held: "void",
                };
            },
        ],
        [
            WINDOW_HOOK,
            (call, spelling) => {
                const [name, hook] = plainArguments(call, spelling, 2, 2);
                const key = name?.constant?.value;
                if (typeof key !== "string")
                    return spelling.refuse(
                        "A Window hook needs a name known at generation.",
                    );
                return {
                    cpp: `bbl::pal::define_window_hook(${cppStringLiteral(key)}, bbl::ir::void_callback(${spelling.convert(hook!, "value")}))`,
                    held: "void",
                };
            },
        ],
    ];
}

/**
 * The Window realm's platform objects (`mutation-observer-shapes.ts`): an
 * observer of attribute changes, its callback called with no argument.
 */
function windowObjectRows(): [string, Speller][] {
    const observer = (
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
    ): string =>
        (call.receiver &&
            handleOf(call.receiver.held) === "worker-mutation-observer") ||
        call.receiver?.held === "value"
            ? spelling.convert(
                  call.receiver,
                  heldHandle("worker-mutation-observer"),
              )
            : spelling.refuse(
                  "A MutationObserver the IR does not hold as its handle is not spelled yet.",
              );
    return [
        // The engine's gamepad slots, each a snapshot of its gamepad
        // (`gamepads_value`).
        [
            "navigator.getGamepads",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                const engine =
                    spelling.engine() ??
                    spelling.refuse(
                        "A gamepad read in a program without its engine is not spelled yet.",
                    );
                return {
                    cpp: `bbl::ir::gamepads_value(${engine})`,
                    held: "value",
                };
            },
        ],
        // A media query list over the Window realm's viewport and input.
        [
            "matchMedia",
            (call, spelling) => {
                if (!spelling.realm())
                    spelling.refuse(
                        "matchMedia outside an application realm is not spelled yet.",
                    );
                const [query] = plainArguments(call, spelling, 1, 1);
                if (
                    typeof query!.known === "string" &&
                    !MEDIA_QUERY.represented(query!.known)
                )
                    spelling.refuse(MEDIA_QUERY.refusal);
                return {
                    cpp: MEDIA_QUERY.create(spelling.string(query!)),
                    held: heldHandle("worker-media-query"),
                };
            },
        ],
        // An observer of a retained element's client box, its callback
        // called with no argument; held as a value (`box_engine`).
        [
            "ResizeObserver",
            (call, spelling) => {
                if (!spelling.realm())
                    spelling.refuse(
                        "A ResizeObserver outside an application realm is not spelled yet.",
                    );
                const [callback] = call.arguments;
                if (
                    !call.construct ||
                    call.arguments.length !== 1 ||
                    callback!.spread ||
                    callback!.functionParameters !== 0
                )
                    spelling.refuse(
                        "A ResizeObserver of other than a program function declaring no parameter is not spelled yet.",
                    );
                return {
                    cpp: `bbl::ir::box_engine(bbl::pal::create_resize_observer(bbl::ir::void_callback(${spelling.convert(callback!, "value")})))`,
                    held: "value",
                };
            },
        ],
        ...(["observe", "unobserve", "disconnect"] as const).map(
            (method): [string, Speller] => [
                `ResizeObserver.prototype.${method}`,
                (call, spelling) => {
                    const observer = `bbl::ir::unbox_engine<std::shared_ptr<bbl::pal::ResizeObserver>>(${call.receiver ? spelling.convert(call.receiver, "value") : spelling.refuse("A ResizeObserver method takes its observer.")}, "a ResizeObserver")`;
                    if (method === "disconnect") {
                        plainArguments(call, spelling, 0, 0);
                        return {
                            cpp: `${observer}->disconnect()`,
                            held: "void",
                        };
                    }
                    const [observed] = plainArguments(call, spelling, 1, 1);
                    return {
                        cpp: `${observer}->${method}(${element(
                            observed,
                            spelling,
                            "A resize observation's target",
                            "Resize observation requires a retained Window element.",
                        )})`,
                        held: "void",
                    };
                },
            ],
        ),
        [
            "MutationObserver",
            (call, spelling) => {
                if (!spelling.realm())
                    spelling.refuse(
                        "A MutationObserver outside an application realm is not spelled yet.",
                    );
                const [callback] = call.arguments;
                if (
                    !call.construct ||
                    call.arguments.length !== 1 ||
                    callback!.spread
                )
                    spelling.refuse(MUTATION_OBSERVER_REFUSALS.callback);
                // A program function (one the call creates, or a local
                // declared once holds) declaring no parameter: called with
                // none of the records the browser passes.
                if (callback!.functionParameters !== 0)
                    spelling.refuse(
                        "A MutationObserver callback other than a program function declaring no parameter is not spelled yet.",
                    );
                return {
                    cpp: createMutationObserverCpp(
                        `bbl::ir::void_callback(${spelling.convert(callback!, "value")})`,
                    ),
                    held: heldHandle("worker-mutation-observer"),
                };
            },
        ],
        [
            "MutationObserver.prototype.observe",
            (call, spelling) => {
                if (
                    call.arguments.length !== 2 ||
                    call.arguments.some((argument) => argument.spread)
                )
                    spelling.refuse(MUTATION_OBSERVER_REFUSALS.method);
                const [observed, options] = call.arguments as [
                    IntrinsicOperand,
                    IntrinsicOperand,
                ];
                const known = options.known;
                if (
                    known === undefined ||
                    known === null ||
                    typeof known !== "object" ||
                    Array.isArray(known)
                )
                    return spelling.refuse(MUTATION_OBSERVER_REFUSALS.literal);
                const observation = mutationObservation(
                    Object.entries(known).map(([name, value]) => ({
                        name,
                        value:
                            typeof value === "boolean"
                                ? value
                                : Array.isArray(value)
                                  ? value.map((item) =>
                                        typeof item === "string"
                                            ? item
                                            : undefined,
                                    )
                                  : undefined,
                    })),
                );
                if ("refusal" in observation)
                    return spelling.refuse(observation.refusal);
                return {
                    cpp: mutationObserveCpp(
                        observer(call, spelling),
                        element(
                            observed,
                            spelling,
                            "A mutation observation's target",
                            MUTATION_OBSERVER_REFUSALS.element,
                        ),
                        observation,
                        cppStringLiteral,
                    ),
                    held: "void",
                };
            },
        ],
        [
            "MutationObserver.prototype.disconnect",
            (call, spelling) => {
                if (call.arguments.length !== 0)
                    spelling.refuse(MUTATION_OBSERVER_REFUSALS.method);
                return {
                    cpp: mutationDisconnectCpp(observer(call, spelling)),
                    held: "void",
                };
            },
        ],
    ];
}

/**
 * The features one call of an intrinsic needs beyond its name's
 * (`INTRINSIC_FEATURES`): a created SVG element's, by each tag it may
 * create (`svgCreationFeatures`); a stringified value's `toJSON` step
 * where its type may reach one (`mayReachToJson`).
 */
export function intrinsicCallFeatures(
    name: string,
    args: readonly IrArgument[],
    checker: ts.TypeChecker,
): readonly Feature[] {
    if (name === "JSON.stringify") {
        const value = args[0];
        return value &&
            (value.spread || mayReachToJson(checker, value.value.type))
            ? ["data:json-to-json"]
            : [];
    }
    if (WINDOW_LISTENER_NAMES.has(name)) {
        const type =
            args[0] && !args[0].spread && possibleValues(args[0].value);
        const [only, ...others] = type || [];
        const family =
            typeof only === "string" && others.length === 0
                ? windowDomListenerFamily(only)
                : undefined;
        const feature = family && domListenerFeature(family);
        return family
            ? ["input:dom", ...(feature ? [feature] : [])]
            : ["platform:window", "ui:rml", "input:dom", "data:json"];
    }
    if (
        name !== "document.createElementNS" &&
        name !== "Document.prototype.createElementNS"
    )
        return [];
    const tag = args[1];
    const tags = tag && !tag.spread ? possibleValues(tag.value) : undefined;
    return [
        ...new Set(
            (tags ?? []).flatMap((each) =>
                typeof each === "string" ? svgCreationFeatures(each) : [],
            ),
        ),
    ];
}

/** The Web Storage area a row's name (`localStorage.getItem`) is a method of. */
function webStorageArea(name: string): keyof typeof WEB_STORAGE_AREAS {
    return name.startsWith("sessionStorage.")
        ? "sessionStorage"
        : "localStorage";
}

/**
 * `localStorage` and `sessionStorage`'s methods (`STORAGE_METHODS`,
 * `storageValue`): each the area's own
 * operation on string keys and values, `getItem` answering null for a
 * missing key.
 */
function webStorageRows(): [string, Speller][] {
    return Object.keys(WEB_STORAGE_AREAS).flatMap((area) =>
        [...STORAGE_METHODS].map((method): [string, Speller] => [
            `${area}.${method}`,
            (call, spelling) => {
                const name = `${area}.${method}`;
                const operation =
                    storageValue(WEB_STORAGE_AREAS[webStorageArea(name)].cpp)
                        .recordProperties?.[method]?.cpp ??
                    spelling.refuse(`${name} is not spelled yet.`);
                const operands = plainArguments(
                    call,
                    spelling,
                    method === "setItem" ? 2 : 1,
                    method === "setItem" ? 2 : 1,
                ).map((operand) => spelling.convert(operand, "string"));
                const called = `${operation}(${operands.join(", ")})`;
                return method === "getItem"
                    ? {
                          cpp: `[](const bbl::js::Nullable<std::string>& found) { return found.has_value() ? bbl::ir::Value(found.value()) : bbl::ir::Value(bbl::js::Null{}); }(${called})`,
                          held: "value",
                      }
                    : { cpp: called, held: "void" };
            },
        ]),
    );
}

// Each row family, built once: the feature tables, headers, and IR_INTRINSICS read it.
const UI_ROWS = uiRows();
const DOM_LISTENER_ROWS = domListenerRows();
const WORKER_ROWS = workerRows();
const WINDOW_LISTENER_ROWS = windowListenerRows();
const WINDOW_OBJECT_ROWS = windowObjectRows();
const WEB_STORAGE_ROWS = webStorageRows();
const NATIVE_INTRINSIC_ROWS: readonly NativeIntrinsicRow[] = [
    ...webDataRows(),
    ...webStreamRows(),
    ...objectUrlRows(),
    ...webAudioRows(),
    ...localeRows(),
];

/** The window listener rows' names, whose features each call's type decides. */
const WINDOW_LISTENER_NAMES: ReadonlySet<string> = new Set(
    WINDOW_LISTENER_ROWS.map(([name]) => name),
);

/** The IR runtime header each intrinsic row needs (`bblite/<header>`). */
export const IR_INTRINSIC_HEADERS: ReadonlyMap<string, string> = new Map(
    NATIVE_INTRINSIC_ROWS.flatMap((row): [string, string][] =>
        row.header ? [[row.name, row.header]] : [],
    ),
);

/** The features an intrinsic's native operations need, reached where it is called. */
export const INTRINSIC_FEATURES: ReadonlyMap<string, readonly Feature[]> =
    new Map([
        ...[
            ...UI_ROWS.map(([name]) => name),
            ...IR_DOCUMENT_ROOTS.keys(),
            "document.activeElement",
        ].map((name): [string, readonly Feature[]] => [name, ["ui:rml"]]),
        ...[...WORKER_ROWS.map(([name]) => name), "self"].map(
            (name): [string, readonly Feature[]] => [
                name,
                ["platform:workers"],
            ],
        ),
        ...DOM_LISTENER_ROWS.map(([name]): [string, readonly Feature[]] => [
            name,
            ["ui:rml", "input:dom"],
        ]),
        ...WINDOW_OBJECT_ROWS.map(([name]): [string, readonly Feature[]] => [
            name,
            name === "navigator.getGamepads"
                ? ["input:gamepad"]
                : ["platform:window", "ui:rml"],
        ]),
        ...[...DISPATCH_CUSTOM_EVENTS.values()].map(
            ({ name }): [string, readonly Feature[]] => [
                name,
                ["input:dom", "data:json"],
            ],
        ),
        ...WEB_STORAGE_ROWS.map(([name]): [string, readonly Feature[]] => [
            name,
            [WEB_STORAGE_AREAS[webStorageArea(name)].feature],
        ]),
        // A canvas's focus is the native surface's; an element's is the
        // UI's, which holding the element reached.
        ["HTMLInputElement.prototype.setCustomValidity", []],
        ["HTMLOrSVGElement.prototype.focus", []],
        // A window listener's are its type's (`intrinsicCallFeatures`).
        ...[...WINDOW_LISTENER_NAMES].map(
            (name): [string, readonly Feature[]] => [name, []],
        ),
        // Each web, audio, and locale row carries its own features.
        ...NATIVE_INTRINSIC_ROWS.map((row): [string, readonly Feature[]] => [
            row.name,
            row.features,
        ]),
    ]);

/**
 * `new Intl.NumberFormat(locale)` and its `format`: the platform ICU
 * formatter (`pal_locale.hpp`), held as a value (`box_engine`).
 */
function localeRows(): NativeIntrinsicRow[] {
    const features: readonly Feature[] = ["data:locale"];
    const makeFormatter = (
        locale: IntrinsicOperand | undefined,
        options: IntrinsicOperand | undefined,
        spelling: IntrinsicSpelling,
    ): string => {
        const localesCpp = locale
            ? `bbl::pal::requested_locales(${spelling.string(locale)})`
            : "std::vector<std::string>{}";
        const optsCpp = options
            ? `[&](const bbl::ir::Value& o) -> bbl::pal::NumberFormatOptions { bbl::pal::NumberFormatOptions r{}; if (!bbl::ir::is_nullish(o)) { const auto num = [&](const char* k, std::optional<double>& dst) { const auto v = bbl::ir::get(o, k); if (!v.is<bbl::ir::Undefined>()) dst = bbl::ir::to_number(v); }; const auto str = [&](const char* k, std::optional<std::string>& dst) { const auto v = bbl::ir::get(o, k); if (!v.is<bbl::ir::Undefined>()) dst = bbl::ir::to_string(v); }; str("localeMatcher", r.locale_matcher); str("style", r.style); num("minimumIntegerDigits", r.minimum_integer_digits); num("minimumFractionDigits", r.minimum_fraction_digits); num("maximumFractionDigits", r.maximum_fraction_digits); num("minimumSignificantDigits", r.minimum_significant_digits); num("maximumSignificantDigits", r.maximum_significant_digits); const auto ug = bbl::ir::get(o, "useGrouping"); if (!ug.is<bbl::ir::Undefined>()) { if (ug.is<bool>()) r.use_grouping = bbl::ir::unbox<bool>(ug) ? std::string("always") : std::string(""); else r.use_grouping = bbl::ir::to_string(ug); } } return r; }(${spelling.convert(options, "value")})`
            : "bbl::pal::NumberFormatOptions{}";
        return `bbl::pal::make_number_format(${localesCpp}, ${optsCpp})`;
    };
    return [
        {
            name: "Intl.NumberFormat",
            features,
            spell: (call, spelling) => {
                const [locale, options] = plainArguments(call, spelling, 0, 2);
                return {
                    cpp: `bbl::ir::box_engine(${makeFormatter(locale, options, spelling)})`,
                    held: "value",
                };
            },
        },
        {
            name: "NumberFormat.prototype.format",
            features,
            spell: (call, spelling) => {
                const [value] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::pal::number_format_format(bbl::ir::unbox_engine<bbl::pal::NumberFormat>(${receiver(call, spelling, "value")}, "an Intl.NumberFormat"), ${spelling.number(value!)})`,
                    held: "string",
                };
            },
        },
        {
            name: "Number.prototype.toLocaleString",
            features,
            spell: (call, spelling) => {
                const [locale, options] = plainArguments(call, spelling, 0, 2);
                const value = numberReceiver(call, spelling, "toLocaleString");
                return {
                    cpp: `bbl::pal::number_format_format(${makeFormatter(locale, options, spelling)}, ${value})`,
                    held: "string",
                };
            },
        },
    ];
}

/** Promises, timers and the realm's end. */
function promiseRows(): [string, Speller][] {
    const timer =
        (repeat: boolean): Speller =>
        (call, spelling) => {
            const [callback, delay, ...extra] = plainArguments(
                call,
                spelling,
                1,
                Number.POSITIVE_INFINITY,
            );
            return {
                cpp: `bbl::ir::set_timer(${spelling.convert(callback!, "value")}, ${optionalValue(spelling, delay)}, {${extra.map((argument) => spelling.convert(argument, "value")).join(", ")}}, ${repeat})`,
                held: "number",
            };
        };
    return [
        ["Promise", dynamicFunction("construct_promise", 1, 1, "value")],
        ["Promise.resolve", dynamicFunction("promise_resolve", 0, 1, "value")],
        ["Promise.reject", dynamicFunction("promise_reject", 0, 1, "value")],
        ["Promise.all", dynamicFunction("promise_all", 1, 1, "value")],
        [
            "Promise.allSettled",
            dynamicFunction("promise_all_settled", 1, 1, "value"),
        ],
        ["Promise.race", dynamicFunction("promise_race", 1, 1, "value")],
        [
            "Promise.prototype.then",
            dynamicFunction("promise_then", 0, 2, "value", "value"),
        ],
        [
            "Promise.prototype.catch",
            dynamicFunction("promise_catch", 0, 1, "value", "value"),
        ],
        [
            "Promise.prototype.finally",
            dynamicFunction("promise_finally", 0, 1, "value", "value"),
        ],
        // The schedulers and their cancels, by the names schedulers.ts owns.
        ...[...SCHEDULERS].flatMap(([name, kind]): [string, Speller][] =>
            kind === "timeout" || kind === "interval"
                ? [[name, timer(kind === "interval")]]
                : kind === "microtask"
                  ? [[name, dynamicFunction("queue_microtask", 1, 1, "void")]]
                  : kind === "frame"
                    ? [
                          [
                              name,
                              dynamicFunction(
                                  "request_animation_frame",
                                  1,
                                  1,
                                  "number",
                              ),
                          ],
                      ]
                    : [],
        ),
        ...[...CANCELS].flatMap(([name, kind]): [string, Speller][] =>
            kind === "timeout" || kind === "interval"
                ? [[name, dynamicFunction("clear_timer", 0, 1, "void")]]
                : kind === "frame"
                  ? [
                        [
                            name,
                            dynamicFunction(
                                "cancel_animation_frame",
                                0,
                                1,
                                "void",
                            ),
                        ],
                    ]
                  : [],
        ),
        ["close", dynamicFunction("close_realm", 0, 0, "void")],
    ];
}

/**
 * RegExp: a construction of known pattern and flags is a literal's
 * (`regexpConstruction`); another is made at run
 * time, where the `u` flag's rewrite is not.
 */
function regexpRows(): [string, Speller][] {
    return [
        [
            "RegExp",
            (call, spelling) => {
                const [pattern, flags] = plainArguments(call, spelling, 0, 2);
                const known = (operand: IntrinsicOperand | undefined) =>
                    operand === undefined
                        ? ""
                        : typeof operand.constant?.value === "string"
                          ? operand.constant.value
                          : undefined;
                const source = known(pattern);
                const given = known(flags);
                if (source !== undefined && given !== undefined)
                    return {
                        cpp: regexpLiteralCpp(
                            source,
                            given,
                            `bbl::ir::regexp_source(${cppStringLiteral(source)})`,
                            "constructors",
                            spelling,
                        ),
                        held: "value",
                    };
                if (given?.includes("u"))
                    spelling.refuse(
                        "A RegExp made at run time with the u flag is not spelled: its pattern is rewritten at compile time.",
                    );
                return {
                    cpp: `bbl::ir::new_regexp(${optionalValue(spelling, pattern)}, ${optionalValue(spelling, flags)})`,
                    held: "value",
                };
            },
        ],
        [
            "RegExp.prototype.test",
            (call, spelling) => {
                const [text] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ir::regexp_test(${receiver(call, spelling, "value")}, ${spelling.string(text!)})`,
                    held: "boolean",
                };
            },
        ],
        [
            "RegExp.prototype.exec",
            (call, spelling) => {
                const [text] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ir::regexp_exec(${receiver(call, spelling, "value")}, ${spelling.string(text!)})`,
                    held: "value",
                };
            },
        ],
    ];
}

/**
 * A RegExp of a known pattern and flags (`regexpConstruction`), a
 * literal's or a known construction's, `source` the C++ of
 * its `source`; refuses where that does.
 */
export function regexpLiteralCpp(
    pattern: string,
    flags: string,
    source: string,
    site: "literals" | "constructors",
    spelling: Pick<IntrinsicSpelling, "refuse">,
): string {
    const construction = regexpConstruction(pattern, flags, site);
    if ("refusal" in construction) return spelling.refuse(construction.refusal);
    return `bbl::ir::make_regexp(${construction.cpp}, ${source}, ${cppStringLiteral(flags)})`;
}

/**
 * URLSearchParams over the runtime's `js::SearchParams`: its initializer (a string, a record, pairs) and the
 * list's reads and writes.
 */
function searchParamsRows(): [string, Speller][] {
    const params = (call: IntrinsicCall, spelling: IntrinsicSpelling) =>
        receiver(call, spelling, "value");
    // The optional value `has` and `delete` compare, absent where not given.
    const optionalString = (
        value: IntrinsicOperand | undefined,
        spelling: IntrinsicSpelling,
    ): string => (value ? `, ${spelling.string(value)}` : "");
    return [
        [
            "URLSearchParams",
            (call, spelling) => {
                if (!call.construct)
                    spelling.refuse(
                        "URLSearchParams called without new throws a TypeError, which is not spelled yet.",
                    );
                const [init] = plainArguments(call, spelling, 0, 1);
                return {
                    cpp: `bbl::ir::new_search_params(${init ? spelling.convert(init, "value") : ""})`,
                    held: "value",
                };
            },
        ],
        [
            "URLSearchParams.prototype.get",
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ir::search_params_get(${params(call, spelling)}, ${spelling.string(name!)})`,
                    held: "value",
                };
            },
        ],
        [
            "URLSearchParams.prototype.has",
            (call, spelling) => {
                const [name, value] = plainArguments(call, spelling, 1, 2);
                return {
                    cpp: `bbl::ir::search_params_has(${params(call, spelling)}, ${spelling.string(name!)}${optionalString(value, spelling)})`,
                    held: "boolean",
                };
            },
        ],
        [
            "URLSearchParams.prototype.set",
            (call, spelling) => {
                const [name, value] = plainArguments(call, spelling, 2, 2);
                return {
                    cpp: `bbl::ir::search_params_set(${params(call, spelling)}, ${spelling.string(name!)}, ${spelling.string(value!)})`,
                    held: "void",
                };
            },
        ],
        [
            "URLSearchParams.prototype.delete",
            (call, spelling) => {
                const [name, value] = plainArguments(call, spelling, 1, 2);
                return {
                    cpp: `bbl::ir::search_params_delete(${params(call, spelling)}, ${spelling.string(name!)}${optionalString(value, spelling)})`,
                    held: "void",
                };
            },
        ],
        [
            "URLSearchParams.prototype.toString",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ir::search_params_string(${params(call, spelling)})`,
                    held: "string",
                };
            },
        ],
    ];
}

/**
 * Date: its time value and its UTC fields (`dateFieldMethod`,
 * `dateUtcArgumentsCpp`). Local time (a string form,
 * calendar fields, `get<Field>`) is the platform's, which these rows do
 * not reach.
 */
function dateRows(): [string, Speller][] {
    const date = (call: IntrinsicCall, spelling: IntrinsicSpelling) =>
        `bbl::ir::date_of(${receiver(call, spelling, "value")})`;
    const fieldRows = DATE_FIELD_METHODS.flatMap(
        (method): [string, Speller][] => {
            const spec = dateFieldMethod(method);
            if (!spec?.utc) return [];
            return [
                [
                    `Date.prototype.${method}`,
                    (call, spelling) => {
                        const fields = plainArguments(
                            call,
                            spelling,
                            spec.setter ? 1 : 0,
                            spec.arity,
                        ).map((field) => spelling.number(field));
                        return {
                            cpp: dateFieldMethodCpp(
                                spec,
                                date(call, spelling),
                                fields,
                            ),
                            held: "number",
                        };
                    },
                ],
            ];
        },
    );
    return [
        [
            "Date",
            (call, spelling) => {
                if (!call.construct)
                    spelling.refuse(
                        "Date called without new is the local time as a string, which is not spelled yet.",
                    );
                if (call.arguments.length > 1)
                    spelling.refuse(
                        "A Date of calendar fields reads them in local time, which is not spelled yet.",
                    );
                const [value] = plainArguments(call, spelling, 0, 1);
                if (value?.held === "string")
                    spelling.refuse(
                        "A Date parsed from a string reads local time, which is not spelled yet.",
                    );
                return {
                    cpp: !value
                        ? `bbl::ir::make_date(${EPOCH_MILLISECONDS_CPP})`
                        : value.held === "number"
                          ? `bbl::ir::make_date(${value.cpp})`
                          : `bbl::ir::new_date(${spelling.convert(value, "value")})`,
                    held: "value",
                };
            },
        ],
        [
            "Date.UTC",
            (call, spelling) => ({
                cpp: `bbl::js::date_utc(${dateUtcArgumentsCpp(
                    plainArguments(call, spelling, 0, 7).map((field) =>
                        spelling.number(field),
                    ),
                )})`,
                held: "number",
            }),
        ],
        ...["getTime", "valueOf"].map((method): [string, Speller] => [
            `Date.prototype.${method}`,
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ir::date_time(${receiver(call, spelling, "value")})`,
                    held: "number",
                };
            },
        ]),
        [
            "Date.prototype.setTime",
            (call, spelling) => {
                const [time] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ir::date_set_time(${receiver(call, spelling, "value")}, ${spelling.number(time!)})`,
                    held: "number",
                };
            },
        ],
        [
            "Date.prototype.toISOString",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ir::date_iso_string(${receiver(call, spelling, "value")})`,
                    held: "string",
                };
            },
        ],
        ...fieldRows,
    ];
}

/**
 * An iterator's `next()` and a generator's `next()` and `return(value)`.
 * A value `next(v)` passes in is evaluated and unread: a yield's value
 * is not spelled.
 */
function iteratorRows(): [string, Speller][] {
    const step = (call: IntrinsicCall, spelling: IntrinsicSpelling) => {
        const [given] = plainArguments(call, spelling, 0, 1);
        const next = `bbl::ir::iterator_step(${receiver(call, spelling, "value")})`;
        return {
            cpp: given ? `(static_cast<void>(${given.cpp}), ${next})` : next,
            held: "value" as const,
        };
    };
    return [
        ["Iterator.prototype.next", step],
        ["Generator.prototype.next", step],
        [
            "Generator.prototype.return",
            (call, spelling) => {
                const [value] = plainArguments(call, spelling, 0, 1);
                return {
                    cpp: `bbl::ir::generator_return(${receiver(call, spelling, "value")}, ${optionalValue(spelling, value)})`,
                    held: "value",
                };
            },
        ],
    ];
}

/** Map, Set, WeakMap and WeakSet: their constructions and methods. */
function collectionRows(): [string, Speller][] {
    const iterator =
        (kind: "keys" | "values" | "entries"): Speller =>
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::collection_iterator(${receiver(call, spelling, "value")}, bbl::ir::IteratorState::Kind::${kind})`,
                held: "value",
            };
        };
    const rows: [string, Speller][] = [
        ["Map", dynamicFunction("make_map", 0, 1, "value")],
        ["Set", dynamicFunction("make_set", 0, 1, "value")],
        ["WeakMap", dynamicFunction("make_weak_map", 0, 0, "value")],
        ["WeakSet", dynamicFunction("make_weak_set", 0, 0, "value")],
        [
            "Map.prototype.get",
            dynamicFunction("map_get", 1, 1, "value", "value"),
        ],
        [
            "Map.prototype.set",
            dynamicFunction("map_set", 2, 2, "value", "value"),
        ],
        [
            "WeakMap.prototype.get",
            dynamicFunction("map_get", 1, 1, "value", "value"),
        ],
        [
            "WeakMap.prototype.set",
            dynamicFunction("map_set", 2, 2, "value", "value"),
        ],
        [
            "Set.prototype.add",
            dynamicFunction("set_add", 1, 1, "value", "value"),
        ],
        [
            "WeakSet.prototype.add",
            dynamicFunction("set_add", 1, 1, "value", "value"),
        ],
    ];
    for (const owner of ["Map", "Set", "WeakMap", "WeakSet"]) {
        rows.push(
            [
                `${owner}.prototype.has`,
                dynamicFunction("collection_has", 1, 1, "boolean", "value"),
            ],
            [
                `${owner}.prototype.delete`,
                dynamicFunction("collection_delete", 1, 1, "boolean", "value"),
            ],
        );
        if (owner.startsWith("Weak")) continue;
        rows.push(
            [
                `${owner}.prototype.clear`,
                dynamicFunction("collection_clear", 0, 0, "void", "value"),
            ],
            [
                `${owner}.prototype.forEach`,
                dynamicFunction("collection_for_each", 1, 1, "void", "value"),
            ],
            [`${owner}.prototype.keys`, iterator("keys")],
            [`${owner}.prototype.values`, iterator("values")],
            [`${owner}.prototype.entries`, iterator("entries")],
        );
    }
    return rows;
}

/** Each typed array class: its construction, `from`, `of` and its methods. */
function typedArrayRows(): [string, Speller][] {
    return [...TYPED_ARRAY_KINDS.keys()]
        .map((name) => [name, typedArrayClassElementCpp(name)!] as const)
        .flatMap(([name, element]): [string, Speller][] => [
            [
                name,
                (call, spelling) => {
                    // A native number array's elements, copied.
                    const [source] = call.arguments;
                    if (
                        call.arguments.length === 1 &&
                        source &&
                        elementsOf(source.held) === "number"
                    )
                        return {
                            cpp: `bbl::ir::typed_value_from<${element}>(${source.cpp})`,
                            held: "value",
                        };
                    return dynamicFunction(
                        `make_typed<${element}>`,
                        0,
                        3,
                        "value",
                    )(call, spelling);
                },
            ],
            [
                `${name}.from`,
                (call, spelling) => {
                    const [source, map] = plainArguments(call, spelling, 1, 2);
                    const values = map
                        ? `bbl::ir::array_from(${spelling.convert(source!, "value")}, ${spelling.convert(map, "value")})`
                        : spelling.convert(source!, "value");
                    return {
                        cpp: `bbl::ir::make_typed<${element}>(${values})`,
                        held: "value",
                    };
                },
            ],
            [
                `${name}.of`,
                (call, spelling) => ({
                    cpp: `bbl::ir::typed_of<${element}>({${plainArguments(
                        call,
                        spelling,
                        0,
                        Number.POSITIVE_INFINITY,
                    )
                        .map((argument) => spelling.convert(argument, "value"))
                        .join(", ")}})`,
                    held: "value",
                }),
            ],
            [
                `${name}.prototype.join`,
                arrayMethod("typed_join", ["string"], 0, "string"),
            ],
            [
                `${name}.prototype.set`,
                arrayMethod("typed_set", ["value", "number"], 1, "void"),
            ],
            [
                `${name}.prototype.indexOf`,
                arrayMethod("typed_index_of", ["value", "number"], 1, "number"),
            ],
            [
                `${name}.prototype.includes`,
                arrayMethod(
                    "typed_includes",
                    ["value", "number"],
                    1,
                    "boolean",
                ),
            ],
            ...(["subarray", "slice"] as const).map(
                (method): [string, Speller] => [
                    `${name}.prototype.${method}`,
                    (call, spelling) => {
                        const [start, end] = plainArguments(
                            call,
                            spelling,
                            0,
                            2,
                        );
                        return {
                            cpp: `bbl::ir::typed_${method}(${receiver(call, spelling, "value")}, ${start ? spelling.number(start) : "0.0"}, ${end ? parameter(spelling, end, "end") : infinity})`,
                            held: "value",
                        };
                    },
                ],
            ),
            [
                `${name}.prototype.fill`,
                (call, spelling) => {
                    const [value, start, end] = plainArguments(
                        call,
                        spelling,
                        1,
                        3,
                    );
                    return {
                        cpp: `bbl::ir::typed_fill(${receiver(call, spelling, "value")}, ${spelling.number(value!)}, ${start ? spelling.number(start) : "0.0"}, ${end ? parameter(spelling, end, "end") : infinity})`,
                        held: "value",
                    };
                },
            ],
            // `typed.copyWithin(target, start, end)`: the typed array, its
            // run moved as the shared array helper moves it.
            [
                `${name}.prototype.copyWithin`,
                (call, spelling) => {
                    const [target, start, end] = plainArguments(
                        call,
                        spelling,
                        1,
                        3,
                    );
                    return {
                        cpp: `bbl::ir::typed_copy_within(${receiver(call, spelling, "value")}, ${spelling.number(target!)}, ${start ? spelling.number(start) : "0.0"}, ${end ? parameter(spelling, end, "end") : infinity})`,
                        held: "value",
                    };
                },
            ],
            [
                `${name}.prototype.map`,
                (call, spelling) => {
                    const [callback, thisArg] = plainArguments(
                        call,
                        spelling,
                        1,
                        2,
                    );
                    return {
                        cpp: `bbl::ir::typed_map(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}${thisArg ? `, ${spelling.convert(thisArg, "value")}` : ""})`,
                        held: "value",
                    };
                },
            ],
        ]);
}

/** `Error`, `TypeError` and `RangeError` called as constructors. */
function errorConstructor(name: string): Speller {
    return (call, spelling) => {
        const [message, options] = plainArguments(call, spelling, 0, 2);
        return {
            cpp: `bbl::ir::make_error("${name}", ${message ? spelling.convert(message, "string") : "std::string()"}${options ? `, ${spelling.convert(options, "value")}` : ""})`,
            held: "value",
        };
    };
}

/** An optional argument as a value, undefined where it is not passed. */
function optionalValue(
    spelling: IntrinsicSpelling,
    argument: IntrinsicOperand | undefined,
): string {
    return argument ? spelling.convert(argument, "value") : "bbl::ir::Value()";
}

/**
 * `new DataView(...)` and its reads, `new TextDecoder(...)` and its
 * decode, `new DOMRect(...)` and an element's `getBoundingClientRect()`,
 * `new URL(...)`, a form's `new FormData(...)` and its entries, and
 * `new AbortController()` and its signal (`ir_web.hpp`).
 */
function webDataRows(): NativeIntrinsicRow[] {
    const row = (name: string, spell: Speller): NativeIntrinsicRow => ({
        name,
        spell,
        header: "ir_web.hpp",
        features: ["platform:web-objects"],
    });
    /** The DataView lanes a `get` reads (`bbl::ir::DataViewLane`), by method name. */
    const lanes = [
        ["Uint8", "uint8"],
        ["Int8", "int8"],
        ["Uint16", "uint16"],
        ["Int16", "int16"],
        ["Uint32", "uint32"],
        ["Int32", "int32"],
        ["Float32", "float32"],
        ["Float64", "float64"],
    ] as const;
    const constructed =
        (name: string, helper: string, max: number): Speller =>
        (call, spelling) => {
            if (!call.construct)
                spelling.refuse(`${name} called without new is a TypeError.`);
            const args = plainArguments(call, spelling, 0, max);
            return {
                cpp: `bbl::ir::${helper}(${Array.from({ length: max }, (_, index) => optionalValue(spelling, args[index])).join(", ")})`,
                held: "value",
            };
        };
    return [
        row("DataView", constructed("DataView", "make_data_view", 3)),
        ...lanes.map(([method, lane]) =>
            row(`DataView.prototype.get${method}`, (call, spelling) => {
                const [offset, little] = plainArguments(call, spelling, 1, 2);
                // A native DataView, or a number offset and a boolean or
                // absent endianness, pass unboxed.
                const native = call.receiver?.held === "dataview";
                const view = native
                    ? call.receiver.cpp
                    : receiver(call, spelling, "value");
                const unboxed =
                    offset!.held === "number" &&
                    (!little || little.held === "boolean");
                return {
                    cpp:
                        unboxed || native
                            ? `bbl::ir::data_view_get<bbl::ir::DataViewLane::${lane}>(${view}, ${spelling.convert(offset!, "number")}, ${little ? (little.held === "boolean" ? little.cpp : `bbl::ir::truthy(${spelling.convert(little, "value")})`) : "false"})`
                            : `bbl::ir::data_view_get<bbl::ir::DataViewLane::${lane}>(${view}, ${optionalValue(spelling, offset)}, ${optionalValue(spelling, little)})`,
                    held: "number",
                };
            }),
        ),
        row("TextDecoder", constructed("TextDecoder", "make_text_decoder", 2)),
        row("DOMRect", constructed("DOMRect", "dom_rect_of", 4)),
        row("URL", constructed("URL", "url_of", 2)),
        row("URL.prototype.toString", (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::to_string(bbl::ir::detail::url_get<&bbl::js::Url::href>(${receiver(call, spelling, "value")}, {}))`,
                held: "string",
            };
        }),
        row(
            "AbortController",
            constructed("AbortController", "make_abort_controller", 0),
        ),
        // A reason other than undefined is no native error yet.
        row("AbortController.prototype.abort", (call, spelling) => {
            if (call.arguments.length > 0)
                spelling.refuse(
                    "An AbortController's abort with a reason is not spelled yet.",
                );
            return {
                cpp: `bbl::ir::detail::abort_controller_abort_method(${receiver(call, spelling, "value")}, {})`,
                held: "value",
            };
        }),
        row("AbortSignal.prototype.throwIfAborted", (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::detail::abort_signal_throw_if_aborted_method(${receiver(call, spelling, "value")}, {})`,
                held: "value",
            };
        }),
        // A retained form's entries (`ui_form_entries`), or none.
        row("FormData", (call, spelling) => {
            if (!call.construct)
                spelling.refuse("FormData called without new is a TypeError.");
            const [form] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: form
                    ? `bbl::ir::make_form_data(bbl::ui_form_entries(${domEngine(spelling)}, ${element(form, spelling, "A FormData's form")}))`
                    : "bbl::ir::make_form_data()",
                held: "value",
            };
        }),
        ...(
            [
                ["get", "get", 1, 1],
                ["getAll", "get_all", 1, 1],
                ["has", "has", 1, 1],
                ["set", "set", 2, 2],
                ["append", "append", 2, 2],
                ["delete", "delete", 1, 1],
            ] as const
        ).map(([method, thunk, min, max]) =>
            row(`FormData.prototype.${method}`, (call, spelling) => {
                const args = plainArguments(call, spelling, min, max);
                return {
                    cpp: `bbl::ir::detail::form_data_${thunk}_method(${receiver(call, spelling, "value")}, ${spelling.array(args)})`,
                    held: "value",
                };
            }),
        ),
        // Measured at the call: the engine's surface canvas at the client
        // origin (no CSS box around it natively), its size the client box;
        // a retained UI element its laid-out border box.
        row("Element.prototype.getBoundingClientRect", (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            const surface = spelling.surfaceClientBox();
            return {
                cpp: surface
                    ? `bbl::ir::make_dom_rect(0.0, 0.0, ${surface.width}, ${surface.height})`
                    : `[](const bbl::UiClientRect& box) { return bbl::ir::make_dom_rect(box.left, box.top, box.offset_width, box.offset_height); }(bbl::ui_get_client_rect(${domEngine(spelling)}, ${element(call.receiver, spelling, "A measured element")}))`,
                held: "value",
            };
        }),
        row("TextDecoder.prototype.decode", (call, spelling) => {
            const [input, options] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::ir::text_decoder_decode(${receiver(call, spelling, "value")}, ${optionalValue(spelling, input)}, ${optionalValue(spelling, options)})`,
                held: "string",
            };
        }),
    ];
}

/** `URL.createObjectURL(blob)` and `URL.revokeObjectURL(url)` (`ir_web_files.hpp`). */
function objectUrlRows(): NativeIntrinsicRow[] {
    const inRealm = (name: string, spelling: IntrinsicSpelling): void => {
        if (!spelling.realm())
            spelling.refuse(
                `${name} outside an application realm is not spelled yet.`,
            );
    };
    const row = (name: string, spell: Speller): NativeIntrinsicRow => ({
        name,
        spell,
        header: "ir_web_files.hpp",
        features: ["platform:web-objects", "browser:file"],
    });
    return [
        row("URL.createObjectURL", (call, spelling) => {
            inRealm("URL.createObjectURL", spelling);
            const [blob] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::create_object_url(${spelling.convert(blob!, "value")})`,
                held: "string",
            };
        }),
        row("URL.revokeObjectURL", (call, spelling) => {
            inRealm("URL.revokeObjectURL", spelling);
            const [url] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::revoke_object_url(${spelling.convert(url!, "value")})`,
                held: "void",
            };
        }),
    ];
}

/**
 * A Web Audio graph an application builds: its context's node factories and
 * decode, a node's edges and a source's schedule, a parameter's automation,
 * each held as its handle and spelled through its records
 * (`webAudioMemberCall`); each row carries its own features (a decode's
 * decoders are its bytes', which the engine reach finds).
 */
function webAudioRows(): NativeIntrinsicRow[] {
    const row = (
        name: string,
        spell: Speller,
        extra: readonly Feature[] = [],
    ): NativeIntrinsicRow => ({
        name,
        spell,
        features: ["audio:engine", ...extra],
    });
    const context = (call: IntrinsicCall, spelling: IntrinsicSpelling) =>
        receiver(call, spelling, heldHandle("audio-context"));
    const node = (call: IntrinsicCall, spelling: IntrinsicSpelling) =>
        receiver(call, spelling, heldHandle("audio-node"));
    const numbers =
        (
            record: string,
            method: string,
            held: Held,
            min: number,
            max: number,
        ): Speller =>
        (call, spelling) => {
            const args = plainArguments(call, spelling, min, max);
            return {
                cpp: webAudioMemberCall(record, method)(
                    receiver(call, spelling, held),
                    args.map((each) => spelling.number(each)),
                ),
                held: "void",
            };
        };
    return [
        ...AUDIO_NODE_FACTORIES.map(([name, , feature]) =>
            row(
                `BaseAudioContext.prototype.${name}`,
                (call, spelling) => {
                    plainArguments(call, spelling, 0, 0);
                    return {
                        cpp: webAudioMemberCall("AudioContext", name)(
                            context(call, spelling),
                            [],
                        ),
                        held: heldHandle("audio-node"),
                    };
                },
                feature ? [feature] : [],
            ),
        ),
        // A buffer of the context's (`createBuffer(channels, frames, rate)`).
        row(
            "BaseAudioContext.prototype.createBuffer",
            (call, spelling) => ({
                cpp: webAudioMemberCall("AudioContext", "createBuffer")(
                    context(call, spelling),
                    plainArguments(call, spelling, 3, 3).map((each) =>
                        spelling.number(each),
                    ),
                ),
                held: heldHandle("audio-buffer"),
            }),
            ["audio:buffer-source"],
        ),
        // A channel's samples: a view of the buffer's, which a store writes.
        row("AudioBuffer.prototype.getChannelData", (call, spelling) => {
            const [channel] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::typed_value(${webAudioMemberCall(
                    "AudioBuffer",
                    "getChannelData",
                )(receiver(call, spelling, heldHandle("audio-buffer")), [
                    spelling.number(channel!),
                ])})`,
                held: "value",
            };
        }),
        // A promise of the decoded buffer, which settles on the realm.
        row(
            "BaseAudioContext.prototype.decodeAudioData",
            (call, spelling) => {
                const [encoded] = plainArguments(call, spelling, 1, 1);
                if (!spelling.realm())
                    spelling.refuse(
                        "decodeAudioData outside an application realm is not spelled yet.",
                    );
                return {
                    cpp: `bbl::ir::promise_boxed(${webAudioMemberCall(
                        "AudioContext",
                        "decodeAudioData",
                    )(context(call, spelling), [
                        `bbl::ir::array_buffer_of(${spelling.convert(encoded!, "value")}, "BaseAudioContext.prototype.decodeAudioData")`,
                    ])})`,
                    held: "value",
                };
            },
            ["audio:buffer-source", "audio:decoded-buffer"],
        ),
        // `connect(node)` returns the node; `connect(param)` undefined.
        row("AudioNode.prototype.connect", (call, spelling) => {
            const [destination] = plainArguments(call, spelling, 1, 1);
            const param = handleOf(destination!.held) === "audio-param";
            const cpp = webAudioMemberCall("AudioNode", "connect")(
                node(call, spelling),
                [
                    spelling.convert(
                        destination!,
                        heldHandle(param ? "audio-param" : "audio-node"),
                    ),
                ],
            );
            return param
                ? { cpp: `static_cast<void>(${cpp})`, held: "void" }
                : { cpp, held: heldHandle("audio-node") };
        }),
        row("AudioNode.prototype.disconnect", (call, spelling) => {
            const [destination, ...indices] = plainArguments(
                call,
                spelling,
                0,
                3,
            );
            return {
                cpp: webAudioMemberCall("AudioNode", "disconnect")(
                    node(call, spelling),
                    destination
                        ? [
                              spelling.convert(
                                  destination,
                                  heldHandle("audio-node"),
                              ),
                              ...indices.map((each) => spelling.number(each)),
                          ]
                        : [],
                ),
                held: "void",
            };
        }),
        ...(
            [
                ["AudioScheduledSourceNode", "start", 3],
                ["AudioBufferSourceNode", "start", 3],
                ["AudioScheduledSourceNode", "stop", 1],
            ] as const
        ).map(([owner, method, max]) =>
            row(
                `${owner}.prototype.${method}`,
                numbers("AudioNode", method, heldHandle("audio-node"), 0, max),
            ),
        ),
        ...AUDIO_PARAM_SCHEDULES.map(([method]) =>
            row(
                `AudioParam.prototype.${method}`,
                numbers("AudioParam", method, heldHandle("audio-param"), 2, 2),
            ),
        ),
        row(
            "AudioParam.prototype.cancelScheduledValues",
            numbers(
                "AudioParam",
                "cancelScheduledValues",
                heldHandle("audio-param"),
                0,
                1,
            ),
        ),
    ];
}

/**
 * A Blob and its stream, a stream piped through a (de)compression
 * transform, a FileReader, a Response over a stream and its `arrayBuffer()`
 * (`ir_web_streams.hpp`, `ir_web_compression.hpp`, `ir_web_files.hpp`):
 * an application realm's.
 */
function webStreamRows(): NativeIntrinsicRow[] {
    const streamRow = (
        name: string,
        spell: Speller,
        extra: readonly Feature[] = [],
    ): NativeIntrinsicRow => ({
        name,
        spell,
        header: "ir_web_streams.hpp",
        features: ["platform:web-objects", ...extra],
    });
    const fileRow = (name: string, spell: Speller): NativeIntrinsicRow => ({
        name,
        spell,
        header: "ir_web_files.hpp",
        features: ["platform:web-objects", "browser:file"],
    });
    const compressionRow = (
        name: string,
        spell: Speller,
    ): NativeIntrinsicRow => ({
        name,
        spell,
        header: "ir_web_compression.hpp",
        features: ["platform:web-objects", "platform:compression"],
    });
    const inRealm = (name: string, spelling: IntrinsicSpelling): void => {
        if (!spelling.realm())
            spelling.refuse(
                `${name} outside an application realm is not spelled yet.`,
            );
    };
    const construct =
        (
            name: string,
            helper: (args: readonly string[]) => string,
            min: number,
            max: number,
        ): Speller =>
        (call, spelling) => {
            inRealm(name, spelling);
            if (!call.construct)
                spelling.refuse(`${name} called without new is a TypeError.`);
            const args = plainArguments(call, spelling, min, max);
            return {
                cpp: helper(
                    Array.from({ length: max }, (_, index) =>
                        optionalValue(spelling, args[index]),
                    ),
                ),
                held: "value",
            };
        };
    const method =
        (name: string, helper: string, arity: number): Speller =>
        (call, spelling) => {
            inRealm(name, spelling);
            const args = plainArguments(call, spelling, arity, arity);
            return {
                cpp: `bbl::ir::${helper}(${[
                    receiver(call, spelling, "value"),
                    ...args.map((each) => spelling.convert(each, "value")),
                ].join(", ")})`,
                held: "value",
            };
        };
    // A method whose trailing arguments may be left out.
    const optionalMethod =
        (name: string, helper: string, most: number): Speller =>
        (call, spelling) => {
            inRealm(name, spelling);
            const args = plainArguments(call, spelling, 0, most);
            return {
                cpp: `bbl::ir::${helper}(${[
                    receiver(call, spelling, "value"),
                    ...args.map((each) => spelling.convert(each, "value")),
                ].join(", ")})`,
                held: "value",
            };
        };
    return [
        streamRow(
            "Blob",
            construct(
                "Blob",
                ([parts, options]) =>
                    `bbl::ir::make_blob(${parts}, ${options})`,
                0,
                2,
            ),
            ["browser:file"],
        ),
        streamRow(
            "Blob.prototype.stream",
            method("Blob.stream", "blob_stream", 0),
        ),
        fileRow("Blob.prototype.text", method("Blob.text", "blob_text", 0)),
        fileRow(
            "FileReader",
            construct("FileReader", () => "bbl::ir::make_file_reader()", 0, 0),
        ),
        fileRow(
            "FileReader.prototype.readAsText",
            method("FileReader.readAsText", "file_reader_read_as_text", 1),
        ),
        streamRow(
            "ReadableStream.prototype.pipeThrough",
            method("ReadableStream.pipeThrough", "stream_pipe_through", 1),
        ),
        // A program's underlying source, its reader and its controller.
        streamRow(
            "ReadableStream",
            construct(
                "ReadableStream",
                ([source]) => `bbl::ir::make_readable_stream(${source})`,
                0,
                1,
            ),
        ),
        streamRow(
            "ReadableStream.prototype.getReader",
            method("ReadableStream.getReader", "stream_get_reader", 0),
        ),
        streamRow(
            "ReadableStream.prototype.cancel",
            optionalMethod("ReadableStream.cancel", "stream_cancel", 1),
        ),
        streamRow(
            "ReadableStreamDefaultReader.prototype.read",
            method("ReadableStreamDefaultReader.read", "reader_read", 0),
        ),
        streamRow(
            "ReadableStreamGenericReader.prototype.cancel",
            optionalMethod(
                "ReadableStreamGenericReader.cancel",
                "reader_cancel",
                1,
            ),
        ),
        streamRow(
            "ReadableStreamDefaultReader.prototype.releaseLock",
            method(
                "ReadableStreamDefaultReader.releaseLock",
                "reader_release_lock",
                0,
            ),
        ),
        streamRow(
            "ReadableStreamDefaultController.prototype.enqueue",
            method(
                "ReadableStreamDefaultController.enqueue",
                "controller_enqueue",
                1,
            ),
        ),
        streamRow(
            "ReadableStreamDefaultController.prototype.close",
            method(
                "ReadableStreamDefaultController.close",
                "controller_close",
                0,
            ),
        ),
        streamRow(
            "ReadableStreamDefaultController.prototype.error",
            optionalMethod(
                "ReadableStreamDefaultController.error",
                "controller_error",
                1,
            ),
        ),
        ...(["CompressionStream", "DecompressionStream"] as const).map((name) =>
            compressionRow(
                name,
                construct(
                    name,
                    ([format]) =>
                        `bbl::ir::make_byte_transform(${name === "DecompressionStream"}, ${format})`,
                    1,
                    1,
                ),
            ),
        ),
        streamRow(
            "Response",
            construct(
                "Response",
                ([body, init]) => `bbl::ir::make_response(${body}, ${init})`,
                1,
                2,
            ),
        ),
        streamRow(
            "Body.prototype.arrayBuffer",
            method("Response.arrayBuffer", "response_array_buffer", 0),
        ),
        streamRow(
            "Body.prototype.text",
            method("Response.text", "response_text", 0),
        ),
        streamRow(
            "Body.prototype.json",
            method("Response.json", "response_json", 0),
        ),
        streamRow("fetch", (call, spelling) => {
            inRealm("fetch", spelling);
            const [url, init] = plainArguments(call, spelling, 1, 2);
            const fetch =
                spelling.packagedFetch() ??
                spelling.refuse(
                    "A fetch of a URL other than one generation knows or chooses among is not spelled yet.",
                );
            const callCpp = `bbl::ir::fetch_response(${fetch(spelling.string(url!))})`;
            return {
                cpp: init
                    ? `(static_cast<void>(${spelling.convert(init, "value")}), ${callCpp})`
                    : callCpp,
                held: "value",
            };
        }),
    ];
}

export const IR_INTRINSICS: ReadonlyMap<string, Speller> = new Map<
    string,
    Speller
>([
    ...mathRows(),
    ...WORKER_ROWS,
    // Browser instrumentation, erased: the arguments run, and nothing is
    // written (`console_erased`).
    ...CONSOLE_METHODS.map((method): [string, Speller] => [
        `console.${method}`,
        (call, spelling) => ({
            cpp: `bbl::ir::console_erased(${spelling.array(spreadableArguments(call, spelling, 0))})`,
            held: "void",
        }),
    ]),
    [
        "Array.prototype.push",
        (call, spelling) => {
            const items = spreadableArguments(call, spelling, 0);
            // Values pushed as they are, without an array of them between.
            return {
                cpp: items.some((item) => item.spread)
                    ? `bbl::ir::array_push(${receiver(call, spelling, "value")}, ${spelling.array(items)})`
                    : `bbl::ir::array_push_values(${[receiver(call, spelling, "value"), ...items.map((item) => spelling.convert(item, "value"))].join(", ")})`,
                held: "number",
            };
        },
    ],
    ["Array.prototype.pop", arrayMethod("array_pop", [], 0, "value")],
    [
        "Array.prototype.toSorted",
        arrayMethod("array_to_sorted", ["value"], 0, "value"),
    ],
    [
        "Array",
        (call, spelling) => ({
            cpp: `bbl::ir::array_construct(${spelling.array(spreadableArguments(call, spelling, 0))})`,
            held: "value",
        }),
    ],
    ...["CallableFunction", "NewableFunction", "Function"].flatMap(
        (owner): [string, Speller][] => [
            [
                `${owner}.prototype.call`,
                (call, spelling) => {
                    const [self, ...values] = spreadableArguments(
                        call,
                        spelling,
                        0,
                    );
                    if (self?.spread)
                        spelling.refuse(
                            "call with a spread receiver is not spelled.",
                        );
                    return {
                        cpp: `bbl::ir::function_call(${receiver(call, spelling, "value")}, ${optionalValue(spelling, self)}, ${spelling.array(values)})`,
                        held: "value",
                    };
                },
            ],
            [
                `${owner}.prototype.apply`,
                (call, spelling) => {
                    const [self, values] = plainArguments(call, spelling, 0, 2);
                    return {
                        cpp: `bbl::ir::function_apply(${receiver(call, spelling, "value")}, ${optionalValue(spelling, self)}, ${optionalValue(spelling, values)})`,
                        held: "value",
                    };
                },
            ],
            [
                `${owner}.prototype.bind`,
                (call, spelling) => {
                    const [self, ...values] = spreadableArguments(
                        call,
                        spelling,
                        0,
                    );
                    if (self?.spread)
                        spelling.refuse(
                            "bind with a spread receiver is not spelled.",
                        );
                    return {
                        cpp: `bbl::ir::function_bind(${receiver(call, spelling, "value")}, ${optionalValue(spelling, self)}, ${spelling.array(values)})`,
                        held: "value",
                    };
                },
            ],
        ],
    ),
    [
        "Number.prototype.toFixed",
        (call, spelling) => {
            const [digits] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: `bbl::js::number_to_fixed(${numberReceiver(call, spelling, "toFixed")}, ${digits ? spelling.number(digits) : "0.0"})`,
                held: "string",
            };
        },
    ],
    [
        "Number.prototype.toExponential",
        (call, spelling) => {
            const [digits] = plainArguments(call, spelling, 0, 1);
            const value = numberReceiver(call, spelling, "toExponential");
            return {
                cpp: digits
                    ? `bbl::js::number_to_exponential(${value}, ${spelling.number(digits)})`
                    : spelling.refuse(
                          "Number.prototype.toExponential without digits is not spelled yet.",
                      ),
                held: "string",
            };
        },
    ],
    [
        "Number.prototype.toPrecision",
        (call, spelling) => {
            const [digits] = plainArguments(call, spelling, 0, 1);
            const value = numberReceiver(call, spelling, "toPrecision");
            return {
                cpp: digits
                    ? `bbl::js::number_to_precision(${value}, ${spelling.number(digits)})`
                    : jsNumberToString(value),
                held: "string",
            };
        },
    ],
    [
        "Number.prototype.toString",
        (call, spelling) => {
            const [radix] = plainArguments(call, spelling, 0, 1);
            const value = numberReceiver(call, spelling, "toString");
            return {
                cpp: radix
                    ? `bbl::js::number_to_string_radix(${value}, ${spelling.number(radix)})`
                    : jsNumberToString(value),
                held: "string",
            };
        },
    ],
    [
        "Date.now",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return { cpp: EPOCH_MILLISECONDS_CPP, held: "number" };
        },
    ],
    [
        "performance.now",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            // An engine frame's clock is the platform's, which capture paces;
            // a program without one reads its own event loop's.
            return {
                cpp:
                    spelling.engine() === undefined
                        ? "bbl::pal::EventLoop::current().now()"
                        : PERFORMANCE_MILLISECONDS_CPP,
                held: "number",
            };
        },
    ],
    ...(
        [
            ["String.fromCharCode", "string_from_char_codes"],
            ["String.fromCodePoint", "string_from_code_points"],
        ] as const
    ).map(([name, helper]): [string, Speller] => [
        name,
        (call, spelling) => ({
            cpp: `bbl::js::${helper}({${plainArguments(
                call,
                spelling,
                0,
                Number.POSITIVE_INFINITY,
            )
                .map((value) => spelling.number(value))
                .join(", ")}})`,
            held: "string",
        }),
    ]),
    [
        "String.prototype.substr",
        (call, spelling) => {
            const [start, length] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::js::string_substr(${receiver(call, spelling, "string")}, ${start ? spelling.number(start) : "0.0"}, ${length ? parameter(spelling, length, "end") : infinity})`,
                held: "string",
            };
        },
    ],
    [
        "String.prototype.at",
        (call, spelling) => {
            const [index] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::string_at(${receiver(call, spelling, "string")}, ${spelling.number(index!)})`,
                held: "value",
            };
        },
    ],
    ...["parseInt", "Number.parseInt"].map((name): [string, Speller] => [
        name,
        dynamicFunction("parse_int", 1, 2, "number"),
    ]),
    ...["parseFloat", "Number.parseFloat"].map((name): [string, Speller] => [
        name,
        dynamicFunction("parse_float", 1, 1, "number"),
    ]),
    ["Array.prototype.sort", arrayMethod("array_sort", ["value"], 0, "value")],
    ...(
        [
            ["find", false, false],
            ["findIndex", false, true],
            ["findLast", true, false],
            ["findLastIndex", true, true],
        ] as const
    ).map(([name, last, index]): [string, Speller] => [
        `Array.prototype.${name}`,
        (call, spelling) => {
            const [callback] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::array_find(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}, ${last}, ${index})`,
                held: "value",
            };
        },
    ]),
    ...(["some", "every"] as const).map((name): [string, Speller] => [
        `Array.prototype.${name}`,
        (call, spelling) => {
            const [callback] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::array_some(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}, ${name === "every"})`,
                held: "boolean",
            };
        },
    ]),
    ...(["reduce", "reduceRight"] as const).map((name): [string, Speller] => [
        `Array.prototype.${name}`,
        (call, spelling) => {
            const [callback, initial] = plainArguments(call, spelling, 1, 2);
            return {
                cpp: `bbl::ir::array_reduce(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}, ${name === "reduceRight"}, ${initial ? `std::optional<bbl::ir::Value>(${spelling.convert(initial, "value")})` : "std::nullopt"})`,
                held: "value",
            };
        },
    ]),
    [
        "Array.prototype.includes",
        arrayMethod("array_includes", ["value", "number"], 1, "boolean"),
    ],
    [
        "Array.prototype.lastIndexOf",
        arrayMethod("array_last_index_of", ["value", "number"], 1, "number"),
    ],
    [
        "Array.prototype.splice",
        (call, spelling) => {
            const [start, count, ...items] = spreadableArguments(
                call,
                spelling,
                1,
            );
            if (start?.spread || count?.spread)
                spelling.refuse(
                    "Array.prototype.splice with a spread start or count is not spelled.",
                );
            const tail = count
                ? `, ${spelling.number(count)}, ${spelling.array(items)}`
                : "";
            return {
                cpp: `bbl::ir::array_splice(${receiver(call, spelling, "value")}, ${spelling.number(start!)}${tail})`,
                held: "value",
            };
        },
    ],
    ["Array.prototype.shift", arrayMethod("array_shift", [], 0, "value")],
    ["Array.prototype.unshift", variadicArrayMethod("array_unshift", "number")],
    ["Array.prototype.concat", variadicArrayMethod("array_concat", "value")],
    ["Array.prototype.reverse", arrayMethod("array_reverse", [], 0, "value")],
    [
        "Array.prototype.fill",
        arrayMethod("array_fill", ["value", "number", "end"], 1, "value"),
    ],
    ["Array.prototype.at", arrayMethod("array_at", ["number"], 1, "value")],
    ["Array.prototype.flat", arrayMethod("array_flat", ["number"], 0, "value")],
    [
        "Array.prototype.flatMap",
        arrayMethod("array_flat_map", ["value"], 1, "value"),
    ],
    ...(["keys", "values", "entries"] as const).map(
        (kind): [string, Speller] => [
            `Array.prototype.${kind}`,
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ir::array_iterator(${receiver(call, spelling, "value")}, bbl::ir::IteratorState::Kind::${kind})`,
                    held: "value",
                };
            },
        ],
    ),
    [
        "Object.entries",
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::object_entries(${spelling.convert(value!, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "Object.values",
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::object_entries(${spelling.convert(value!, "value")}, true)`,
                held: "value",
            };
        },
    ],
    [
        "Object.fromEntries",
        dynamicFunction("object_from_entries", 1, 1, "value"),
    ],
    [
        "Object.assign",
        (call, spelling) => {
            const [target, ...sources] = spreadableArguments(call, spelling, 1);
            if (target!.spread)
                spelling.refuse(
                    "Object.assign with a spread target is not spelled.",
                );
            return {
                cpp: `bbl::ir::object_assign(${spelling.convert(target!, "value")}, ${spelling.array(sources)})`,
                held: "value",
            };
        },
    ],
    [
        "Object.hasOwn",
        (call, spelling) => {
            const [object, key] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::has_own(${spelling.convert(object!, "value")}, bbl::ir::property_key(${spelling.convert(key!, "value")}))`,
                held: "boolean",
            };
        },
    ],
    ["Object.is", dynamicFunction("object_is", 2, 2, "boolean")],
    ["Object.freeze", dynamicFunction("object_freeze", 1, 1, "value")],
    ["Object.isFrozen", dynamicFunction("object_is_frozen", 1, 1, "boolean")],
    ["Array.prototype.map", arrayMethod("array_map", ["value"], 1, "value")],
    [
        "Array.prototype.filter",
        arrayMethod("array_filter", ["value"], 1, "value"),
    ],
    [
        "Array.prototype.forEach",
        arrayMethod("array_for_each", ["value"], 1, "void"),
    ],
    [
        "Array.prototype.indexOf",
        arrayMethod("array_index_of", ["value", "number"], 1, "number"),
    ],
    [
        "Array.prototype.join",
        arrayMethod("array_join", ["string"], 0, "string"),
    ],
    [
        "Array.prototype.slice",
        (call, spelling) => {
            const [start, end] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::ir::array_slice(${receiver(call, spelling, "value")}, ${start ? spelling.number(start) : "0.0"}, ${end ? parameter(spelling, end, "end") : infinity})`,
                held: "value",
            };
        },
    ],
    [
        "String.prototype.charAt",
        stringMethod("string_char_at", ["number"], 1, "string"),
    ],
    [
        "String.prototype.charCodeAt",
        (call, spelling) => {
            const [index] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: `bbl::ir::string_char_code_at(${receiver(call, spelling, "string")}, ${index ? spelling.number(index) : "0.0"})`,
                held: "number",
            };
        },
    ],
    [
        "String.prototype.indexOf",
        stringMethod("string_index_of", ["string", "number"], 1, "number"),
    ],
    [
        "String.prototype.lastIndexOf",
        stringMethod("string_last_index_of", ["string", "end"], 1, "number"),
    ],
    [
        "String.prototype.includes",
        stringMethod("string_includes", ["string", "number"], 1, "boolean"),
    ],
    [
        "String.prototype.startsWith",
        stringMethod("string_starts_with", ["string", "number"], 1, "boolean"),
    ],
    [
        "String.prototype.endsWith",
        stringMethod("string_ends_with", ["string", "end"], 1, "boolean"),
    ],
    [
        "String.prototype.repeat",
        stringMethod("string_repeat", ["number"], 1, "string"),
    ],
    [
        "String.prototype.toUpperCase",
        stringMethod("string_to_upper_case", [], 0, "string"),
    ],
    [
        "String.prototype.toLowerCase",
        stringMethod("string_to_lower_case", [], 0, "string"),
    ],
    ["String.prototype.trim", stringMethod("string_trim", [], 0, "string")],
    [
        "String.prototype.trimStart",
        stringMethod("string_trim_start", [], 0, "string"),
    ],
    [
        "String.prototype.trimEnd",
        stringMethod("string_trim_end", [], 0, "string"),
    ],
    // A RegExp's matches (`string_match`, `string_match_all`); a string
    // pattern, which JavaScript makes a RegExp of, is not spelled yet.
    ...(
        [
            ["match", "string_match"],
            ["matchAll", "string_match_all"],
        ] as const
    ).map(([method, helper]): [string, Speller] => [
        `String.prototype.${method}`,
        (call, spelling) => {
            const [pattern] = plainArguments(call, spelling, 1, 1);
            const argument = spelling.argument(0);
            if (argument?.type.getSymbol()?.name !== "RegExp")
                spelling.refuse(
                    `String.prototype.${method} of a pattern other than a RegExp is not spelled yet.`,
                );
            return {
                cpp: `bbl::ir::${helper}(${receiver(call, spelling, "string")}, ${spelling.convert(pattern!, "value")})`,
                held: "value",
            };
        },
    ]),
    [
        "String.prototype.split",
        (call, spelling) => {
            const [separator] = plainArguments(call, spelling, 1, 1);
            return {
                // A RegExp separator: the runtime's dispatch.
                cpp: `bbl::ir::string_split(${receiver(call, spelling, "string")}, ${spelling.convert(separator!, separator!.held === "string" ? "string" : "value")})`,
                held: "value",
            };
        },
    ],
    [
        "String.prototype.slice",
        (call, spelling) => {
            const [start, end] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::js::string_slice(${receiver(call, spelling, "string")}, ${start ? spelling.number(start) : "0.0"}, ${end ? parameter(spelling, end, "end") : infinity})`,
                held: "string",
            };
        },
    ],
    [
        "String.prototype.substring",
        (call, spelling) => {
            const [start, end] = plainArguments(call, spelling, 1, 2);
            return {
                cpp: `bbl::js::string_substring(${receiver(call, spelling, "string")}, ${spelling.number(start!)}, ${end ? parameter(spelling, end, "end") : infinity})`,
                held: "string",
            };
        },
    ],
    ...(["padStart", "padEnd"] as const).map((method): [string, Speller] => [
        `String.prototype.${method}`,
        (call, spelling) => {
            const [length, fill] = plainArguments(call, spelling, 1, 2);
            return {
                cpp: `bbl::js::string_${method === "padStart" ? "pad_start" : "pad_end"}(${receiver(call, spelling, "string")}, ${spelling.number(length!)}, ${fill ? spelling.convert(fill, "string") : 'std::string(" ")'})`,
                held: "string",
            };
        },
    ]),
    ...(["replace", "replaceAll"] as const).map((method): [string, Speller] => [
        `String.prototype.${method}`,
        (call, spelling) => {
            const [search, replacement] = plainArguments(call, spelling, 2, 2);
            // A RegExp pattern or a function replacement: the runtime's dispatch.
            const helper =
                search!.held === "string" && replacement!.held === "string"
                    ? "bbl::js::string_replace"
                    : "bbl::ir::string_replace";
            const operand = (value: IntrinsicOperand): string =>
                helper === "bbl::js::string_replace"
                    ? value.cpp
                    : spelling.convert(value, "value");
            return {
                cpp: `${helper}(${receiver(call, spelling, "string")}, ${operand(search!)}, ${operand(replacement!)}, ${method === "replaceAll"})`,
                held: "string",
            };
        },
    ]),
    [
        "String.prototype.concat",
        (call, spelling) => ({
            cpp: jsConcat([
                receiver(call, spelling, "string"),
                ...plainArguments(
                    call,
                    spelling,
                    0,
                    Number.POSITIVE_INFINITY,
                ).map((argument) => spelling.string(argument)),
            ]),
            held: "string",
        }),
    ],
    [
        "String",
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: value ? spelling.string(value) : "std::string()",
                held: "string",
            };
        },
    ],
    [
        "Object.keys",
        (call, spelling) => {
            const [object] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::object_keys(${spelling.convert(object!, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "JSON.parse",
        (call, spelling) => {
            // A reviver converts both ways; it is refused as an extra argument.
            const [text] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::json_parse(${spelling.string(text!)})`,
                held: "value",
            };
        },
    ],
    // The native window has no session history or address bar: a state
    // entry changes nothing a run observes but its arguments' evaluation.
    ...["history.replaceState", "history.pushState"].map(
        (name): [string, Speller] => [
            name,
            (call, spelling) => ({
                cpp: `static_cast<void>(${spelling.array(plainArguments(call, spelling, 2, 3))})`,
                held: "void",
            }),
        ],
    ),
    [
        "location.reload",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return { cpp: "static_cast<void>(0)", held: "void" };
        },
    ],
    [
        "SubtleCrypto.prototype.digest",
        (call, spelling) => {
            const [algorithm, data] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::subtle_digest(${spelling.convert(algorithm!, "value")}, ${spelling.convert(data!, "value")})`,
                held: "value",
            };
        },
    ],
    // A navigation of this window (the reach read its location at run
    // time), as `location.href`'s store navigates.
    [
        "location.assign",
        (call, spelling) => {
            const [url] = plainArguments(call, spelling, 1, 1);
            const href =
                spelling.runtimeLocation()?.href ??
                spelling.refuse(
                    "location.assign outside a window application reading its location is not spelled.",
                );
            return {
                cpp: windowLocationStoreCpp(
                    "href",
                    spelling.string(url!),
                    href,
                ),
                held: "void",
            };
        },
    ],
    // The window's or the document's dispatch of a CustomEvent it
    // constructs (`dispatchCustomEventsWhole`): its detail crosses as JSON,
    // as the target's custom event listeners read it (`custom_event_value`).
    ...[...DISPATCH_CUSTOM_EVENTS.values()].map(
        ({ name: dispatch, target }): [string, Speller] => [
            dispatch,
            (call, spelling) => {
                const [type, init] = plainArguments(call, spelling, 1, 2);
                const name = type!.constant?.value;
                if (typeof name !== "string" || !isCustomDomEventName(name))
                    spelling.refuse(
                        "A dispatched CustomEvent's type is a custom event name generation knows.",
                    );
                // A nullish init is none, as an absent one.
                const absent = jsonAbsenceCpp("undefined");
                const options = init
                    ? `[](const bbl::ir::Value& init) { return bbl::ir::is_nullish(init) ? ${absent} : bbl::js::json_parse(bbl::ir::json_stringify(init)); }(${spelling.convert(init, "value")})`
                    : absent;
                return {
                    cpp: `bbl::dispatch_custom_event(${domEngine(spelling)}, bbl::DomEventTarget::${target}(), bbl::custom_event_from_options(${cppStringLiteral(name as string)}, ${options}))`,
                    held: "boolean",
                };
            },
        ],
    ),
    [
        "JSON.stringify",
        (call, spelling) => {
            const [value, replacer, space] = plainArguments(
                call,
                spelling,
                1,
                3,
            );
            if (
                replacer &&
                (replacer.constant === undefined ||
                    (replacer.constant.value !== null &&
                        replacer.constant.value !== undefined))
            )
                spelling.refuse(
                    "JSON.stringify with a replacer is not spelled.",
                );
            return {
                cpp: `bbl::ir::json_stringify(${[
                    spelling.convert(value!, "value"),
                    ...(space ? [spelling.number(space)] : []),
                ].join(", ")})`,
                held: "string",
            };
        },
    ],
    ["Number", valueFunction("to_number", "number")],
    ["Boolean", valueFunction("truthy", "boolean")],
    ["Number.isFinite", valueFunction("number_is_finite", "boolean")],
    ["Number.isNaN", valueFunction("number_is_nan", "boolean")],
    ["Number.isInteger", valueFunction("number_is_integer", "boolean")],
    [
        "Number.isSafeInteger",
        valueFunction("number_is_safe_integer", "boolean"),
    ],
    ["isFinite", valueFunction("is_finite", "boolean")],
    ["isNaN", valueFunction("is_nan", "boolean")],
    ["Array.isArray", valueFunction("is_array", "boolean")],
    ...promiseRows(),
    ...UI_ROWS,
    ...DOM_LISTENER_ROWS,
    ...WINDOW_OBJECT_ROWS,
    ...WINDOW_LISTENER_ROWS,
    ...documentListenerRows(),
    ...hostAccessorRows(),
    ...WEB_STORAGE_ROWS,
    ...collectionRows(),
    ...regexpRows(),
    ...dateRows(),
    ...searchParamsRows(),
    ...iteratorRows(),
    ...typedArrayRows(),
    ...NATIVE_INTRINSIC_ROWS.map((row): [string, Speller] => [
        row.name,
        row.spell,
    ]),
    [
        "ArrayBuffer",
        (call, spelling) => {
            const [length] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: `bbl::ir::make_array_buffer(${length ? spelling.number(length) : "0.0"})`,
                held: "value",
            };
        },
    ],
    ["ArrayBuffer.isView", valueFunction("is_view", "boolean")],
    // An absent end is the buffer's length (`relative_slice_bounds`'s +inf).
    [
        "ArrayBuffer.prototype.slice",
        (call, spelling) => {
            const [begin, end] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::ir::array_buffer_slice(${receiver(call, spelling, "value")}, ${begin ? spelling.number(begin) : "0.0"}, ${end ? spelling.number(end) : infinity})`,
                held: "value",
            };
        },
    ],
    [
        "Array.from",
        (call, spelling) => {
            const values = plainArguments(call, spelling, 1, 2).map(
                (argument) => spelling.convert(argument, "value"),
            );
            return {
                cpp: `bbl::ir::array_from(${values.join(", ")})`,
                held: "value",
            };
        },
    ],
    ["Error", errorConstructor("Error")],
    ["TypeError", errorConstructor("TypeError")],
    ["RangeError", errorConstructor("RangeError")],
    // An Error of its own name, "Error" where none is passed.
    [
        "DOMException",
        (call, spelling) => {
            const [message, name] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::ir::make_named_error(${message ? spelling.convert(message, "string") : "std::string()"}, ${name ? spelling.convert(name, "string") : 'std::string("Error")'})`,
                held: "value",
            };
        },
    ],
    [
        "AggregateError",
        (call, spelling) => {
            const [errors, message, options] = plainArguments(
                call,
                spelling,
                1,
                3,
            );
            return {
                cpp: `bbl::ir::make_aggregate_error(${spelling.convert(errors!, "value")}, ${message ? spelling.convert(message, "string") : "std::string()"}${options ? `, ${spelling.convert(options, "value")}` : ""})`,
                held: "value",
            };
        },
    ],
]);
/**
 * The library globals a program reads as function values, each the row of
 * `IR_INTRINSICS` of its name called with this many arguments, or, for a
 * variadic one, with every argument the function value is called with.
 */
export const IR_GLOBAL_FUNCTIONS: ReadonlyMap<string, number | "variadic"> =
    new Map<string, number | "variadic">([
        ...CONSOLE_METHODS.map((method): [string, "variadic"] => [
            `console.${method}`,
            "variadic",
        ]),
        ...[
            "Number",
            "Boolean",
            "String",
            "isFinite",
            "isNaN",
            "Array.isArray",
        ].map((name): [string, number] => [name, 1]),
        ["Date.now", 0],
        ...["isFinite", "isNaN", "isInteger", "isSafeInteger"].map(
            (name): [string, number] => [`Number.${name}`, 1],
        ),
        ...[...MATH_MEMBERS]
            .filter(([, row]) => !row.variadic)
            .map(([member, row]): [string, number] => [
                `Math.${member}`,
                row.arity,
            ]),
    ]);

/** The library's error classes, as the runtime's class tables: `instanceof` and `extends` read them. */
export const IR_ERROR_CLASSES: ReadonlyMap<string, string> = new Map([
    ["Error", "bbl::ir::error_class"],
    ["TypeError", "bbl::ir::type_error_class"],
    ["RangeError", "bbl::ir::range_error_class"],
]);

/** `value instanceof C` for the library's classes a program tests: `value` a `bbl::ir::Value`. */
export const IR_GLOBAL_CLASSES: ReadonlyMap<string, (value: string) => string> =
    new Map([
        ...[
            ...IR_ERROR_CLASSES,
            // Not a base: `super()` spells a message-first error.
            ["AggregateError", "bbl::ir::aggregate_error_class"] as const,
        ].map(([name, table]): [string, (value: string) => string] => [
            name,
            (value) => `bbl::ir::instance_of(${value}, ${table})`,
        ]),
        ["Array", (value) => `bbl::ir::is_array(${value})`],
        // A class the native platform lacks (`windowInterfaceTypeof`): no value is one.
        ["Request", (value) => `(static_cast<void>(${value}), false)`],
        ...[
            ["Map", "bbl::ir::map_class"],
            ["Promise", "bbl::ir::promise_class"],
            ["Set", "bbl::ir::set_class"],
            ["RegExp", "bbl::ir::regexp_class"],
            ["Date", "bbl::ir::date_class"],
            ["URLSearchParams", "bbl::ir::search_params_class"],
            ["URL", "bbl::ir::url_class"],
            ["WeakMap", "bbl::ir::weak_map_class"],
            ["WeakSet", "bbl::ir::weak_set_class"],
            ["ArrayBuffer", "bbl::ir::array_buffer_class"],
            ...[...TYPED_ARRAY_KINDS.keys()]
                .map(
                    (name) => [name, typedArrayClassElementCpp(name)!] as const,
                )
                .map(([name, element]) => [
                    name,
                    `bbl::ir::detail::TypedClass<${element}>::table`,
                ]),
        ].map(([name, table]): [string, (value: string) => string] => [
            name!,
            (value) => `bbl::ir::instance_of(${value}, ${table!})`,
        ]),
    ]);
