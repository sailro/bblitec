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
    type EngineFacts,
    possibleValues,
    recordMember,
    UNKNOWN_AT_GENERATION,
    unview,
} from "./engine.js";
import {
    DISPATCH_CUSTOM_EVENTS,
    FORM_NAMED_ITEM,
    GLOBAL_DEFINE_PROPERTY,
    READ_PACKAGED_ARRAY_BUFFER,
    WINDOW_HOOK,
} from "./synthetic-intrinsics.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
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
    constructedEventFieldsCpp,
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
import {
    IR_CANVAS_HEADER,
    MEDIA_QUERY,
    windowViewportSizeCpp,
} from "../compiler/canvas.js";
import {
    AUDIO_ELEMENT_EVENTS,
    AUDIO_NODE_FACTORIES,
    AUDIO_PARAM_SCHEDULES,
    MEDIA_STREAM_TRACK_LISTS,
} from "../compiler/web-audio-members.js";
import { webAudioMemberCall } from "../lowering/web-platform-schema.js";
import { regexpConstruction } from "../compiler/regexp-unicode.js";
import {
    cssPropertyName,
    cssStylePropertyName,
    nativeUiStyleProperty,
    uiGetStylePropertyCpp,
    uiRemoveStylePropertyCpp,
    uiSetStylePropertyCpp,
} from "../compiler/ui-style-properties.js";
import {
    IR_WEB_FILES_HEADER,
    uiElementLoadErrorListenerCpp,
    uiStyleSurfaceRefusal,
    uiStyleWrite,
} from "./emit-dom.js";
import {
    MATH_MEMBERS,
    describeMathArity,
    mathArityAccepts,
} from "../compiler/math-intrinsics.js";

import type ts from "typescript";
import { mayReachToJson, presentMembers } from "../compiler/type-facts.js";
import { libraryName } from "../compiler/symbols.js";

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
    /** Parsed JSON data held natively (`bbl::js::JsonValue`). */
    | "json"
    | { readonly kind: "handle"; readonly handle: EngineObjectKind }
    /** A native struct (`IrStorage.nativeStructs`), by reference. */
    | { readonly kind: "struct"; readonly id: number }
    /** A native typed array of `element`. */
    | { readonly kind: "array"; readonly element: Held }
    /** A native map or weak map of `key` to `value`. */
    | {
          readonly kind: "map";
          readonly key: Held;
          readonly value: Held;
          readonly weak?: true;
      }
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
    /** A typed function reference holding several closures of one unified signature (`bbl::js::FunctionRef<R(Args...)>`). */
    | {
          readonly kind: "function-ref";
          readonly id: number;
          readonly parameters: readonly Held[];
          readonly result: Held;
      }
    /** A native typed array of the C++ elements `elementType` names. */
    | { readonly kind: "typed"; readonly elementType: string }
    /** A native promise settling to `value` (`bbl::js::Promise<T>`). */
    | { readonly kind: "promise"; readonly value: Held }
    /** A native tagged union of distinct primitives or native kinds (`std::variant<...>`). */
    | {
          readonly kind: "variant";
          readonly members: readonly Held[];
          readonly absent: "none" | "null" | "undefined" | "both";
      };

/** Specification for wrapping a native closure (`heldClosure`) as a C++ callback. */
export interface NativeCallbackSpec {
    readonly params: readonly {
        readonly type: string;
        readonly name: string;
    }[];
    readonly args: readonly {
        readonly cpp: string;
        readonly held: Held;
        /** Explicit `Value` conversion when a natively-typed C++ callback parameter flows to a boxed JS parameter. */
        readonly boxed?: string;
    }[];
    /**
     * What the caller takes of the callback's result: nothing without it, its
     * truth for "boolean", else the result converted to that form.
     */
    readonly result?: Held;
}

export function heldHandle(handle: EngineObjectKind): Held {
    return { kind: "handle", handle };
}

export function heldStruct(id: number): Held {
    return { kind: "struct", id };
}

export function heldArray(element: Held): Held {
    return { kind: "array", element };
}

export function heldMap(key: Held, value: Held, weak?: true): Held {
    return weak
        ? { kind: "map", key, value, weak: true }
        : { kind: "map", key, value };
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

/** How a value held as `held` is held where it may be undefined too, its absences told apart. */
export function orUndefined(held: Held): Held {
    const variant = variantOf(held);
    if (variant)
        return {
            kind: "variant",
            members: variant.members,
            absent:
                variant.absent === "none" || variant.absent === "undefined"
                    ? "undefined"
                    : "both",
        };
    return held === "value" ||
        held === "json" ||
        optionalOf(held)?.absent === "undefined"
        ? held
        : heldOptional("undefined", held);
}

export function heldClosure(fn: number): Held {
    return { kind: "closure", fn };
}

export function heldFunctionRef(
    id: number,
    parameters: readonly Held[],
    result: Held,
): Held {
    return { kind: "function-ref", id, parameters, result };
}

export function heldTyped(elementType: string): Held {
    return { kind: "typed", elementType };
}

export function heldPromise(value: Held): Held {
    return { kind: "promise", value };
}

export function heldVariant(
    members: readonly Held[],
    absent: "none" | "null" | "undefined" | "both",
): Held {
    const unique = new Map<string, Held>();
    for (const member of members) {
        const key = formatHeld(member);
        if (!unique.has(key)) unique.set(key, member);
    }
    const sorted = [...unique.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, member]) => member);
    return { kind: "variant", members: sorted, absent };
}

/**
 * How a value held as one of `kinds` is held: the members they hold and the
 * absences they admit, `absent` with them; dynamic where one is.
 */
export function joinHeld(
    kinds: readonly Held[],
    absent: ReadonlySet<"null" | "undefined">,
): Held {
    const members: Held[] = [];
    const absences = new Set(absent);
    const add = (kind: Held): void => {
        if (typeof kind !== "string" && kind.kind === "optional") {
            absences.add(kind.absent);
            add(kind.value);
        } else if (typeof kind !== "string" && kind.kind === "variant") {
            if (kind.absent !== "none")
                for (const one of kind.absent === "both"
                    ? (["null", "undefined"] as const)
                    : [kind.absent])
                    absences.add(one);
            kind.members.forEach(add);
        } else if (!members.some((member) => heldEquals(member, kind)))
            members.push(kind);
    };
    kinds.forEach(add);
    if (members.length === 0 || members.includes("value")) return "value";
    const [one] = [...absences];
    if (members.length === 1 && absences.size < 2)
        return one ? heldOptional(one, members[0]!) : members[0]!;
    return heldVariant(members, absences.size === 2 ? "both" : (one ?? "none"));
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
                Boolean(left.weak) === Boolean(right.weak) &&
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
        case "function-ref":
            return (
                right.kind === "function-ref" &&
                left.parameters.length === right.parameters.length &&
                heldEquals(left.result, right.result) &&
                left.parameters.every((param, index) =>
                    heldEquals(param, right.parameters[index]!),
                )
            );
        case "typed":
            return (
                right.kind === "typed" && left.elementType === right.elementType
            );
        case "promise":
            return (
                right.kind === "promise" && heldEquals(left.value, right.value)
            );
        case "variant":
            return (
                right.kind === "variant" &&
                left.absent === right.absent &&
                left.members.length === right.members.length &&
                left.members.every((member, index) =>
                    heldEquals(member, right.members[index]!),
                )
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
        case "function-ref":
            return `function-ref:${kind.id}(${kind.parameters.map(formatHeld).join(", ")})->${formatHeld(kind.result)}`;
        case "typed":
            return `typed:${kind.elementType}`;
        case "promise":
            return `promise:${formatHeld(kind.value)}`;
        case "variant":
            return `variant:${kind.absent}:${kind.members.map(formatHeld).join("|")}`;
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

/** The keys and values a native map or weak map holds. */
export function entriesOf(
    kind: Held,
):
    | { readonly key: Held; readonly value: Held; readonly weak?: true }
    | undefined {
    return typeof kind === "object" && kind.kind === "map"
        ? {
              key: kind.key,
              value: kind.value,
              ...(kind.weak ? { weak: true } : {}),
          }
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

/** The typed function reference descriptor, if `kind` is one. */
export function functionRefOf(kind: Held):
    | {
          readonly id: number;
          readonly parameters: readonly Held[];
          readonly result: Held;
      }
    | undefined {
    return typeof kind === "object" && kind.kind === "function-ref"
        ? kind
        : undefined;
}

/** The settled value of a native promise (`bbl::js::Promise<T>`). */
export function promiseOf(kind: Held): Held | undefined {
    return typeof kind === "object" && kind.kind === "promise"
        ? kind.value
        : undefined;
}

/** The members and absence of a native tagged variant (`std::variant<...>`). */
export function variantOf(kind: Held):
    | {
          readonly members: readonly Held[];
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    | undefined {
    return typeof kind === "object" && kind.kind === "variant"
        ? { members: kind.members, absent: kind.absent }
        : undefined;
}

/** Whether a variant holds only boxable primitives (no native structs/containers/closures). */
export function isPrimitiveVariant(kind: Held): boolean {
    const v = variantOf(kind);
    return (
        v !== undefined &&
        v.members.every(
            (m) =>
                m === "number" ||
                m === "string" ||
                m === "boolean" ||
                m === "bigint",
        )
    );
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
    /** What reads the array element it is (`Spelled.element`). */
    readonly element?: string;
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
    readonly functionParameters?: number | undefined;
    /**
     * Where its type declares no parameter and a function it may be has one
     * (`() => void` for `(now = false) => void`): what that parameter is, a
     * boolean the function only asks the truth of (`onlyTestsParameter`) or
     * another.
     */
    readonly hiddenEvent?: "tested boolean" | "other" | undefined;
    /** Whether `JSON.stringify` of its type may answer undefined (`mayStringifyNothing`). */
    readonly stringifiesNothing?: boolean;
    /**
     * Where that function takes one parameter, what it does with it: the
     * members it reads anywhere, the methods it calls directly on it in
     * its own body, whether it is async; undefined where it does anything
     * else with it (`eventParameterUse`).
     */
    readonly eventUse?: EventParameterUse | undefined;
    /**
     * Where it takes one parameter it passes on, no method of its event
     * called anywhere (`eventMethodCalled`): its event's record is
     * `passedEventUse`'s.
     */
    readonly passesEvent?: (() => boolean) | undefined;
    /** Its whole value where it is an object or array generation knows (an options literal). */
    readonly known?: GenerationValue;
    /** Every value generation knows it may hold wherever the call runs (`possibleValues`); undefined where one is unknown. */
    readonly possible?: () => readonly GenerationValue[] | undefined;
    /** Wraps a native closure operand (`heldClosure`) as a C++ callback without `bbl::ir::Function` boxing. */
    readonly nativeCallback?: (spec: NativeCallbackSpec) => string;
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
    /** The C++ type spelling for `held`. */
    cppType(held: Held): string;
    /** The operand's ToString. */
    string(operand: IntrinsicOperand): string;
    /** The operand's ToNumber, as a library operation reads a number argument. */
    number(operand: IntrinsicOperand): string;
    refuse(message: string): never;
    /** The declarations the engine reach lowered for the call where it is `setAttribute("style", known)`. */
    styleAttribute(): string | undefined;
    /** Whether the engine reach audited this call's style property value (`setProperty`). */
    auditedStyle?(): boolean;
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
    /** The document's URL (`documentUrlCpp`), which a navigation resolves against; undefined without a window. */
    documentUrl(): string | undefined;
    /** Whether `held` is a native struct whose group never holds null/undefined (`absent === "none"`). */
    nonNullStruct?(held: Held): boolean;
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

/** The IR runtime header of the web platform's objects. */
export const WEB_HEADER = "ir_web.hpp";

/** An intrinsic row carrying its native features and optional IR runtime header. */
interface NativeIntrinsicRow {
    readonly name: string;
    readonly spell: Speller;
    readonly features: readonly Feature[];
    readonly header?: string;
    /** Boxed helpers used only in the body spelling the operation, never in declarations. */
    readonly bodyHeader?: string;
}

/** A row factory for one body header: `shared` features precede each row's own. */
function bodyHeaderRow(bodyHeader: string, shared: readonly Feature[] = []) {
    return (
        name: string,
        spell: Speller,
        features: readonly Feature[] = [],
    ): NativeIntrinsicRow => ({
        name,
        spell,
        features: [...shared, ...features],
        bodyHeader,
    });
}

const infinity = "std::numeric_limits<double>::infinity()";

/** The console methods programs call, also as function values: each is erased. */
const CONSOLE_METHODS = [
    "log",
    "error",
    "warn",
    "info",
    "debug",
    "table",
    "group",
    "groupEnd",
    "groupCollapsed",
    "time",
    "timeEnd",
    "dir",
    "trace",
] as const;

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

/** The index of the callback a native array method calls with each element, where it takes one. */
export const nativeArrayCallbackIndex = (name: string): number | undefined =>
    ELEMENT_CALLBACK_ROLES.get(name)?.native ? 0 : undefined;

/**
 * The statement appending every item `source` gives to the native array
 * named `out`, of `element`s: another native container's as they are or
 * converted, a value's read by the iteration protocol.
 */
export function appendItems(
    out: string,
    element: Held,
    source: IntrinsicOperand,
    spelling: Pick<IntrinsicSpelling, "convert">,
): string {
    const convert = (cpp: string, held: Held): string =>
        spelling.convert(
            { cpp, held, spread: false, constant: undefined },
            element,
        );
    const items = elementsOf(source.held) ?? membersOf(source.held);
    if (items === undefined)
        return `bbl::ir::native_append_iterable(${out}, ${spelling.convert(source, "value")}, [&](const bbl::ir::Value& item) { return ${convert("item", "value")}; });`;
    return heldEquals(items, element)
        ? `bbl::js::array_append(${out}, ${source.cpp});`
        : `{ const auto& source = ${source.cpp}; for (const auto& item : source) ${out}.push_back(${convert("item", items)}); }`;
}

/**
 * The call of `helper`, which gives a new array of elements of the
 * receiver: with `result`, a native array of elements held otherwise, each
 * converted as it is taken.
 */
function takenItems(
    helper: "native_filter" | "native_slice",
    call: IntrinsicCall,
    result: Held,
    args: readonly string[],
    spelling: IntrinsicSpelling,
): string {
    const { cpp } = call.receiver!;
    const from = nativeElements(call, spelling);
    const to = elementsOf(result);
    return to === undefined || heldEquals(to, from)
        ? `bbl::ir::${helper}(${[cpp, ...args].join(", ")})`
        : `bbl::ir::${helper}<${spelling.cppType(result)}>(${[
              cpp,
              `[&](const auto& item) { return ${spelling.convert({ cpp: "item", held: from, spread: false, constant: undefined }, to)}; }`,
              ...args,
          ].join(", ")})`;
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
                                ? appendItems("values", element, item, spelling)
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
                element !== "boolean" &&
                element !== "json" &&
                !isPrimitiveVariant(element)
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
            if (optional && heldEquals(optional.value, element)) {
                const nullHole = spelling.nonNullStruct?.(element)
                    ? "<true>"
                    : "";
                return {
                    cpp: `bbl::ir::native_pop_optional${nullHole}(${call.receiver!.cpp})`,
                    held: result!,
                };
            }
            return {
                cpp: `bbl::ir::native_pop(${call.receiver!.cpp})`,
                held: element,
            };
        },
    ],
    [
        "Array.prototype.shift",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            const element = nativeElements(call, spelling);
            const result = call.result;
            const optional = result ? optionalOf(result) : undefined;
            if (optional && heldEquals(optional.value, element)) {
                const nullHole = spelling.nonNullStruct?.(element)
                    ? "<true>"
                    : "";
                return {
                    cpp: `bbl::ir::native_shift_optional${nullHole}(${call.receiver!.cpp})`,
                    held: result!,
                };
            }
            return {
                cpp: `bbl::ir::native_shift(${call.receiver!.cpp})`,
                held: element,
            };
        },
    ],
    [
        "Array.prototype.unshift",
        (call, spelling) => {
            const element = nativeElements(call, spelling);
            if (call.arguments.some((item) => item.spread)) {
                return {
                    cpp: `[&]() { auto&& values = ${call.receiver!.cpp}; std::remove_cvref_t<decltype(values)> prefix; ${call.arguments
                        .map((item) =>
                            item.spread
                                ? appendItems("prefix", element, item, spelling)
                                : `prefix.push_back(${spelling.convert(item, element)});`,
                        )
                        .join(
                            " ",
                        )} values.insert(values.begin(), prefix.begin(), prefix.end()); return static_cast<double>(values.size()); }()`,
                    held: "number",
                };
            }
            const items = plainArguments(call, spelling, 0, Infinity);
            return {
                cpp: `bbl::ir::native_unshift(${[call.receiver!.cpp, ...items.map((item) => spelling.convert(item, element))].join(", ")})`,
                held: "number",
            };
        },
    ],
    [
        "Array.prototype.reverse",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::native_reverse(${call.receiver!.cpp})`,
                held: call.receiver!.held,
            };
        },
    ],
    [
        "Array.prototype.flatMap",
        (call, spelling) => {
            const [callback] = plainArguments(call, spelling, 1, 1);
            const element = elementsOf(call.result ?? "value");
            if (!call.result || element === undefined)
                return spelling.refuse(
                    "A native flatMap's result is not native.",
                );
            const { cpp, held } = callback!;
            // Elements the callback's lists hold otherwise than the result.
            const append = heldEquals(held, call.result)
                ? ""
                : `, [&](auto& out, const auto& chunk) { ${appendItems("out", element, { cpp: "chunk", held, spread: true, constant: undefined }, spelling)} }`;
            return {
                cpp: `bbl::ir::native_flat_map${append && `<${spelling.cppType(call.result)}>`}(${call.receiver!.cpp}, ${cpp}${append})`,
                held: call.result,
            };
        },
    ],
    [
        "Array.prototype.concat",
        (call, spelling) => {
            const items = plainArguments(call, spelling, 0, Infinity);
            const recvElem = nativeElements(call, spelling);
            const outHeld = call.result ?? call.receiver!.held;
            const outElem = elementsOf(outHeld) ?? recvElem;
            const initOut = `auto out = ${takenItems("native_slice", call, outHeld, [], spelling)};`;
            return {
                cpp: `[&]() { ${initOut} ${items
                    .map((item) => {
                        return elementsOf(item.held)
                            ? appendItems("out", outElem, item, spelling)
                            : `out.push_back(${spelling.convert(item, outElem)});`;
                    })
                    .join(" ")} return out; }()`,
                held: outHeld,
            };
        },
    ],
    ...(["reduce", "reduceRight"] as const).map((method): [string, Speller] => [
        `Array.prototype.${method}`,
        (call, spelling) => {
            const [callback, initial] = plainArguments(call, spelling, 2, 2);
            const accHeld =
                call.result && call.result !== "void"
                    ? call.result
                    : initial!.held;
            const helper =
                method === "reduce" ? "native_reduce" : "native_reduce_right";
            return {
                cpp: `bbl::ir::${helper}(${call.receiver!.cpp}, ${callback!.cpp}, ${spelling.convert(initial!, accHeld)})`,
                held: accHeld,
            };
        },
    ]),
    [
        "Array.prototype.splice",
        (call, spelling) => {
            const element = nativeElements(call, spelling);
            // `splice(at, count, ...values)` of a native array's values.
            const spread = call.arguments.at(-1);
            if (call.arguments.length === 3 && spread?.spread) {
                const [start, count] = call.arguments;
                return {
                    cpp: `bbl::ir::native_splice_spread(${call.receiver!.cpp}, ${spelling.convert(start!, "number")}, std::optional<double>(${spelling.convert(count!, "number")}), ${heldEquals(spread.held, call.receiver!.held) ? spread.cpp : `[&]() { ${spelling.cppType(call.receiver!.held)} items; ${appendItems("items", element, spread, spelling)} return items; }()`})`,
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
            const [value, start, end] = plainArguments(call, spelling, 1, 3);
            const bounds = [
                ...(start ? [parameter(spelling, start, "number")] : []),
                ...(end ? [parameter(spelling, end, "end")] : []),
            ];
            return {
                cpp: `bbl::ir::native_fill(${[
                    call.receiver!.cpp,
                    spelling.convert(value!, nativeElements(call, spelling)),
                    ...bounds,
                ].join(", ")})`,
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
            const held = call.result ?? call.receiver!.held;
            return {
                cpp: takenItems("native_slice", call, held, bounds, spelling),
                held,
            };
        },
    ],
    [
        "Array.prototype.filter",
        (call, spelling) => {
            const [callback] = plainArguments(call, spelling, 1, 1);
            // Its own type may say more of its elements, as its guard does.
            const present =
                optionalOf(call.result ?? "value")?.value ?? call.result;
            const held =
                present && elementsOf(present) ? present : call.receiver!.held;
            return {
                cpp: takenItems(
                    "native_filter",
                    call,
                    held,
                    [callback!.cpp],
                    spelling,
                ),
                held,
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
    [
        "Array.prototype.sort",
        (call, spelling) => {
            // Undefined elements are put last, never compared.
            const last =
                optionalOf(nativeElements(call, spelling))?.absent ===
                "undefined"
                    ? "<true>"
                    : "";
            // Without a comparator: by the elements' text.
            const [compare] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: compare
                    ? `bbl::ir::native_sort${last}(${call.receiver!.cpp}, ${compare.cpp})`
                    : `bbl::ir::native_sort_text${last}(${call.receiver!.cpp})`,
                held: call.receiver!.held,
            };
        },
    ],
    // Each by how its result is held (undefined: as the callback decides).
    ...(
        [
            ["forEach", "void"],
            ["some", "boolean"],
            ["every", "boolean"],
            ["findIndex", "number"],
            ["find", undefined],
            ["map", undefined],
        ] as const
    ).map(([method, result]): [string, Speller] => [
        `Array.prototype.${method}`,
        (call, spelling) => {
            const [callback] = plainArguments(call, spelling, 1, 1);
            if (
                method === "find" &&
                call.result &&
                typeof call.result === "object" &&
                call.result.kind === "optional" &&
                heldEquals(call.result.value, nativeElements(call, spelling))
            ) {
                const nullHole = spelling.nonNullStruct?.(
                    nativeElements(call, spelling),
                )
                    ? "<true>"
                    : "";
                return {
                    cpp: `bbl::ir::native_find_optional${nullHole}(${call.receiver!.cpp}, ${callback!.cpp})`,
                    held: call.result,
                };
            }
            // An element that may be absent: undefined where none is found.
            const element =
                method === "find" ? nativeElements(call, spelling) : undefined;
            const optional = element && optionalOf(element);
            if (optional)
                return optional.absent === "undefined"
                    ? {
                          cpp: `bbl::ir::native_find(${call.receiver!.cpp}, ${callback!.cpp})`,
                          held: element,
                      }
                    : {
                          cpp: `bbl::ir::native_find_optional(${call.receiver!.cpp}, ${callback!.cpp})`,
                          held: {
                              kind: "optional",
                              absent: "undefined",
                              value: element,
                          },
                      };
            if (element && variantOf(element)) {
                const held = orUndefined(element);
                const found = {
                    cpp: `bbl::ir::native_find_optional(${call.receiver!.cpp}, ${callback!.cpp})`,
                    held: {
                        kind: "optional",
                        absent: "undefined",
                        value: element,
                    },
                    spread: false,
                    constant: undefined,
                } as const;
                return { cpp: spelling.convert(found, held), held };
            }
            if (element && structOf(element) === undefined)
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
                              `A native ${method}'s result is not native.`,
                          ))
                        : nativeElements(call, spelling)),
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

/** Whether a held value maps directly to `bbl::ir::weak_key_identity` without boxing to `Value`. */
function isWeakNativeKey(held: Held): boolean {
    const inner = optionalOf(held)?.value ?? held;
    return (
        structOf(inner) !== undefined ||
        elementsOf(inner) !== undefined ||
        typedOf(inner) !== undefined ||
        functionRefOf(inner) !== undefined ||
        closureOf(inner) !== undefined
    );
}

/** A WeakMap key spelled as a `js::WeakKey`: native refs/arrays/typed arrays/functions skip Value boxing. */
function nativeWeakKeyCpp(
    given: IntrinsicOperand,
    spelling: IntrinsicSpelling,
): string {
    return `bbl::ir::weak_key_identity(${isWeakNativeKey(given.held) ? given.cpp : spelling.convert(given, "value")})`;
}

/**
 * What a native collection method called on `call`'s receiver `ask`s for its
 * argument, a key held as `member`; an absent one, which no collection of
 * `member` holds, finds nothing in the receiver evaluated all the same.
 */
function queried(
    call: IntrinsicCall,
    member: Held,
    spelling: IntrinsicSpelling,
    ask: (on: string, key: string) => string,
): string {
    const [given] = plainArguments(call, spelling, 1, 1);
    const receiver = call.receiver!.cpp;
    const optional = optionalOf(given!.held);
    const asked = ask("on", "*query");
    return optional && heldEquals(optional.value, member)
        ? `[&](auto&& on, const auto& query) { using Found = std::decay_t<decltype(${asked})>; return query.has_value() ? Found(${asked}) : Found{}; }(${receiver}, ${given!.cpp})`
        : ask(receiver, spelling.convert(given!, member));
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
            // Held dynamically: undefined where absent; held as a primitive
            // that may be absent: none there.
            const result = call.result;
            const optional = result ? optionalOf(result) : undefined;
            const [read, held]: [string, Held] =
                optional && heldEquals(optional.value, value)
                    ? ["native_map_find", result!]
                    : call.result === "value" && structOf(value) === undefined
                      ? ["native_map_value", "value"]
                      : ["native_map_get", value];
            return {
                cpp: queried(
                    call,
                    key,
                    spelling,
                    (on, asked) => `bbl::ir::${read}(${on}, ${asked})`,
                ),
                held,
            };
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
            return {
                cpp: queried(
                    call,
                    key,
                    spelling,
                    (on, asked) =>
                        `${on}.${method === "has" ? "has" : "erase"}(${asked})`,
                ),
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
    [
        "Map.prototype.forEach",
        (call, spelling) => {
            nativeEntries(call, spelling);
            const [callback] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::native_map_for_each(${call.receiver!.cpp}, ${callback!.cpp})`,
                held: "void",
            };
        },
    ],
    [
        "WeakMap.prototype.get",
        (call, spelling) => {
            const { value } = nativeEntries(call, spelling);
            const [given] = plainArguments(call, spelling, 1, 1);
            const keyCpp = nativeWeakKeyCpp(given!, spelling);
            const read = `(${call.receiver!.cpp}, ${keyCpp})`;
            const result = call.result;
            const optional = result ? optionalOf(result) : undefined;
            if (optional && heldEquals(optional.value, value))
                return {
                    cpp: `bbl::ir::native_weak_map_find${read}`,
                    held: result!,
                };
            return call.result === "value" && structOf(value) === undefined
                ? {
                      cpp: `bbl::ir::native_weak_map_value${read}`,
                      held: "value",
                  }
                : { cpp: `bbl::ir::native_weak_map_get${read}`, held: value };
        },
    ],
    [
        "WeakMap.prototype.set",
        (call, spelling) => {
            const { value } = nativeEntries(call, spelling);
            const [given, stored] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::native_weak_map_set(${call.receiver!.cpp}, ${nativeWeakKeyCpp(given!, spelling)}, ${spelling.convert(stored!, value)})`,
                held: call.receiver!.held,
            };
        },
    ],
    ...(["has", "delete"] as const).map((method): [string, Speller] => [
        `WeakMap.prototype.${method}`,
        (call, spelling) => {
            nativeEntries(call, spelling);
            const [given] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `${call.receiver!.cpp}.${method === "has" ? "has" : "erase"}(${nativeWeakKeyCpp(given!, spelling)})`,
                held: "boolean",
            };
        },
    ]),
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

/** TypedArray.set can read a native source independently of the destination's storage. */
const typedSet: Speller = (call, spelling) => {
    const args = plainArguments(call, spelling, 1, 2);
    const source = args[0]!;
    const offset = args[1] ? spelling.number(args[1]) : "0.0";
    const lane = typedOf(call.receiver?.held ?? "value");
    const target =
        lane === undefined
            ? receiver(call, spelling, "value")
            : call.receiver!.cpp;
    const sourceLane = typedOf(source.held);
    if (lane !== undefined && lane === sourceLane)
        return {
            cpp: jsTypedArraySet(target, source.cpp, offset),
            held: "void",
        };
    const elements = elementsOf(source.held);
    const variant = variantOf(source.held);
    const input =
        sourceLane !== undefined ||
        (variant?.absent === "none" &&
            variant.members.every((member) => typedOf(member) !== undefined)) ||
        elements === "number" ||
        elements === "value"
            ? source.cpp
            : spelling.convert(source, "value");
    const helper = lane === undefined ? "typed_set" : "native_typed_set";
    return {
        cpp: `bbl::ir::${helper}(${target}, ${input}, ${offset})`,
        held: "void",
    };
};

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
        (call, spelling) => {
            const value = spelling.convert(call.arguments[0]!, "number");
            const start = call.arguments[1]
                ? spelling.convert(call.arguments[1], "number")
                : undefined;
            const endArg = call.arguments[2];
            const end = endArg
                ? endArg.held === "number"
                    ? endArg.cpp
                    : `bbl::ir::typed_end_bound(${spelling.convert(endArg, "value")})`
                : undefined;
            const bounds =
                end !== undefined
                    ? `, ${start ?? "0.0"}, ${end}`
                    : start !== undefined
                      ? `, ${start}`
                      : "";
            return {
                cpp: `bbl::ir::native_typed_fill(${call.receiver!.cpp}, ${value}${bounds})`,
                held: call.receiver!.held,
            };
        },
    ],
    ...(["slice", "subarray"] as const).map((range): [string, Speller] => [
        range,
        (call, spelling) => ({
            cpp: `bbl::js::typed_array_${range}(${call.receiver!.cpp}, ${call.arguments[0] ? spelling.convert(call.arguments[0], "number") : "0.0"}, ${call.arguments[1] ? spelling.convert(call.arguments[1], "number") : "std::numeric_limits<double>::infinity()"})`,
            held: call.receiver!.held,
        }),
    ]),
    ["set", typedSet],
    [
        "reverse",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::js::typed_array_reverse(${call.receiver!.cpp})`,
                held: call.receiver!.held,
            };
        },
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
            // `add` returns the set.
            return method === "add"
                ? {
                      cpp: `${call.receiver!.cpp}.add(${spelling.convert(given!, member)})`,
                      held: call.receiver!.held,
                  }
                : {
                      cpp: queried(
                          call,
                          member,
                          spelling,
                          (on, asked) =>
                              `${on}.${method === "has" ? "has" : "erase"}(${asked})`,
                      ),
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
    [
        "Set.prototype.forEach",
        (call, spelling) => {
            nativeMembers(call, spelling);
            const [callback] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::native_set_for_each(${call.receiver!.cpp}, ${callback!.cpp})`,
                held: "void",
            };
        },
    ],
    ...(["values", "keys"] as const).map((method): [string, Speller] => [
        `Set.prototype.${method}`,
        (call, spelling) => {
            const member = nativeMembers(call, spelling);
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::native_set_values_iterator(${call.receiver!.cpp}, [&](const auto& member) { return ${spelling.convert({ cpp: "member", held: member, spread: false, constant: undefined }, "value")}; })`,
                held: "value",
            };
        },
    ]),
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
    sourceIsNumber = false,
): Speller | undefined {
    if (name === "Array.from")
        // `Array.from({ length }, f)`: f's results (`directCallback`).
        return (call, spelling) => {
            const [length, callback] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::native_from_length(${spelling.number(length!)}, ${callback!.cpp})`,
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
            const optSource = source ? optionalOf(source.held) : undefined;
            const numericLength =
                source !== undefined &&
                !offset &&
                !length &&
                (sourceIsNumber ||
                    source.held === "number" ||
                    (optSource?.absent === "undefined" &&
                        optSource.value === "number"));
            const cpp = (): string => {
                if (!source) return `${type}()`;
                if (indexedElements(source.held) === "number")
                    return `bbl::ir::native_typed_from<${typed}>(${source.cpp})`;
                if (numericLength)
                    return `bbl::ir::native_typed_of_length<${typed}>(${spelling.number(source)})`;
                if (offset)
                    return `bbl::ir::native_typed_view<${typed}>(${spelling.convert(source, "value")}, ${spelling.convert(offset, "number")}${length ? `, ${spelling.convert(length, "number")}` : ""})`;
                return variantNumbers(source.held)
                    ? `std::visit([](const auto& values) { return bbl::ir::native_typed_from<${typed}>(values); }, ${source.cpp})`
                    : `bbl::ir::native_typed_of<${typed}>(${spelling.convert(source, "value")})`;
            };
            return { cpp: cpp(), held: result };
        };
    const mapEntries = entriesOf(result);
    if (
        (name === "Map" && mapEntries !== undefined && !mapEntries.weak) ||
        (name === "WeakMap" && mapEntries?.weak)
    )
        return (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return { cpp: `${type}()`, held: result };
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
            const spreads = call.arguments.filter((each) => each.spread);
            if (
                (member === "max" || member === "min") &&
                spreads.length > 0 &&
                spreads.every((each) => elementsOf(each.held) === "number")
            )
                return {
                    cpp: call.arguments
                        .map((each) =>
                            each.spread
                                ? `bbl::ir::native_extremum(${each.cpp}, ${member === "max"})`
                                : spelling.number(each),
                        )
                        .reduce(
                            (found, each) =>
                                `bbl::js::math_extreme<${member === "max"}>(${found}, ${each})`,
                        ),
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
            if (
                member === "hypot" &&
                call.arguments.some((argument) => argument.spread)
            )
                return {
                    cpp: `bbl::ir::math_hypot(${spelling.array(call.arguments)})`,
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
            if ((member === "max" || member === "min") && values.length === 2) {
                return {
                    cpp: `bbl::js::math_extreme<${member === "max"}>(${spelling.number(values[0]!)}, ${spelling.number(values[1]!)})`,
                    held: "number",
                };
            }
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
function numberPredicateFunction(helper: string): Speller {
    return (call, spelling) => {
        const [value] = plainArguments(call, spelling, 0, 1);
        return {
            cpp: `bbl::ir::${helper}(${value?.held === "number" ? value.cpp : optionalValue(spelling, value)})`,
            held: "boolean",
        };
    };
}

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
    const inner = operand
        ? (optionalOf(operand.held)?.value ?? operand.held)
        : undefined;
    return (inner && handleOf(inner) === "ui-element") ||
        operand?.held === "value"
        ? spelling.convert(operand!, heldHandle("ui-element"))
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
            if (lower === "caption") spelling.refuse(CAPTION_ELEMENT_REFUSAL);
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
    const createTextNode: Speller = (call, spelling) => {
        const [text] = plainArguments(call, spelling, 1, 1);
        return {
            cpp: `bbl::ui_create_text_node(${domEngine(spelling)}, ${spelling.string(text!)})`,
            held: heldHandle("ui-element"),
        };
    };

    const createElementNS: Speller = (call, spelling) => {
        const [namespace, tag] = plainArguments(call, spelling, 2, 2);
        const rawNs = spelling.argument(0);
        const space =
            typeof namespace?.constant?.value === "string"
                ? namespace.constant.value
                : rawNs
                  ? generationValue(rawNs)
                  : undefined;
        const tags = tag?.possible?.() ?? [];
        if (typeof space === "string" && tags.length > 0) {
            for (const each of tags)
                if (typeof each !== "string")
                    spelling.refuse("A created SVG element's tag is a string.");
                else {
                    const refusal = svgCreationRefusal(space, each);
                    if (refusal) spelling.refuse(refusal);
                }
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
            const appendValue = `if (const auto* text = node.get_if<std::string>()) ${uiAppendTextCpp(native, "parent", "*text")}; else static_cast<void>(${uiAppendChildCpp(native, "parent", 'bbl::ir::unbox_engine<bbl::UiElementRef>(node, "a DOM node")')});`;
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
    const insertSiblings =
        (method: "before" | "after" | "replaceWith"): Speller =>
        (call, spelling) => {
            const nodes = plainArguments(
                call,
                spelling,
                0,
                Number.POSITIVE_INFINITY,
            );
            const eng = domEngine(spelling);
            const target = element(
                call.receiver,
                spelling,
                `ChildNode.${method} target`,
            );
            const items = nodes.map((arg) =>
                arg.held === heldHandle("ui-element")
                    ? arg.cpp
                    : arg.held === "string"
                      ? `bbl::ui_create_text_node(${eng}, ${arg.cpp})`
                      : `[&](const bbl::ir::Value& v) -> bbl::UiElementRef { return v.is<std::string>() ? bbl::ui_create_text_node(${eng}, bbl::ir::to_string(v)) : bbl::ir::unbox_engine<bbl::UiElementRef>(v, "a DOM node"); }(${spelling.convert(arg, "value")})`,
            );
            const args = `${eng}, node, {${items.join(", ")}}`;
            const insert =
                method === "replaceWith"
                    ? `bbl::ui_replace_with(${args})`
                    : `bbl::ui_insert_siblings(${args}, ${method === "after" ? "true" : "false"})`;
            return {
                cpp: `[&](bbl::UiElementHandle node) { ${insert}; }(${target})`,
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
    // The element of an id, or null: held as an optional UI element handle.
    const getElementById: Speller = (call, spelling) => {
        const [id] = plainArguments(call, spelling, 1, 1);
        return {
            cpp: `bbl::ir::optional_engine(${uiFindElementByIdCpp(
                domEngine(spelling),
                id?.held === "string"
                    ? id.cpp
                    : spelling.refuse(
                          "An element id not held as a string is not spelled yet.",
                      ),
            )})`,
            held: heldOptional("null", heldHandle("ui-element")),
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
        return `bbl::parse_ui_selector_list(${spelling.string(argument!)})`;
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
    /** The first element a query matches under `root` (the document's `{}`), or null; in the receiver's known markup, its element. */
    const query =
        (root: "document" | "receiver", closest = false): Speller =>
        (call, spelling) => {
            const markup = spelling.markupQuery();
            if (markup?.query)
                return {
                    cpp: `bbl::ir::optional_engine(${markupAmong(call, spelling, markup.nodes, markup.query, false)})`,
                    held: heldOptional("null", heldHandle("ui-element")),
                };
            const [found] = markup?.nodes ?? [];
            return found
                ? {
                      cpp: markupElement(call, spelling, found),
                      held: heldHandle("ui-element"),
                  }
                : unmarkedQuery(root, closest)(call, spelling);
        };
    /** Where a query starts; a dynamic receiver may hold the document (`query_root`). */
    const queryRoot = (
        root: "document" | "receiver",
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
    ): string =>
        root === "document"
            ? "{}"
            : call.receiver?.held === "value"
              ? `bbl::ir::query_root(${call.receiver.cpp})`
              : element(call.receiver, spelling, "A query's element");
    const unmarkedQuery =
        (root: "document" | "receiver", closest: boolean): Speller =>
        (call, spelling) => ({
            cpp: `bbl::ir::optional_engine(${uiQueryElementCpp(
                domEngine(spelling),
                queryRoot(root, call, spelling),
                selectors(call, spelling),
                closest,
            )})`,
            held: heldOptional("null", heldHandle("ui-element")),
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
                      cpp: `bbl::ir::engine_array(bbl::js::Array<bbl::UiElementRef>{${found.map((node) => markupElement(call, spelling, node)).join(", ")}})`,
                      held: "value",
                  }
                : unmarkedQueryAll(root)(call, spelling);
        };
    const unmarkedQueryAll =
        (root: "document" | "receiver"): Speller =>
        (call, spelling) => ({
            cpp: `bbl::ir::engine_array(${uiQueryElementsCpp(
                domEngine(spelling),
                queryRoot(root, call, spelling),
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
                    cpp: `bbl::ir::optional_engine(bbl::ui_form_named_item(${domEngine(spelling)}, ${element(call.receiver, spelling, "A form")}, ${spelling.string(name!)}))`,
                    held: heldOptional("null", heldHandle("ui-element")),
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
        ["document.createTextNode", createTextNode],
        ["Document.prototype.createTextNode", createTextNode],
        ["document.getElementById", getElementById],
        ["Document.prototype.getElementById", getElementById],
        [
            "Node.prototype.contains",
            (call, spelling) => {
                const [other] = plainArguments(call, spelling, 1, 1);
                const parent = element(
                    call.receiver,
                    spelling,
                    "Node.contains's receiver",
                );
                const eng = domEngine(spelling);
                if (other!.held === heldHandle("ui-element"))
                    return {
                        cpp: `bbl::ui_contains(${eng}, ${parent}, ${other!.cpp})`,
                        held: "boolean",
                    };
                if (
                    optionalOf(other!.held) &&
                    handleOf(optionalOf(other!.held)!.value) === "ui-element"
                )
                    return {
                        cpp: `[&](const bbl::UiElementHandle anc, const std::optional<bbl::UiElementRef>& node) -> bool { return node.has_value() && bbl::ui_contains(${eng}, anc, *node); }(${parent}, ${other!.cpp})`,
                        held: "boolean",
                    };
                return {
                    cpp: `[&](const bbl::UiElementHandle anc, const bbl::ir::Value& node) -> bool { if (bbl::ir::is_nullish(node)) return false; if (const auto handle = bbl::ir::engine_handle_if<bbl::UiElementRef>(node)) return bbl::ui_contains(${eng}, anc, *handle); if (bbl::ir::is_engine<bbl::DomEventTargetValue>(node)) return false; return bbl::ui_contains(${eng}, anc, bbl::ir::unbox_engine<bbl::UiElementRef>(node, "a DOM node")); }(${parent}, ${spelling.convert(other!, "value")})`,
                    held: "boolean",
                };
            },
        ],
        [
            "Node.prototype.cloneNode",
            (call, spelling) => {
                const [deep] = plainArguments(call, spelling, 0, 1);
                const node = element(
                    call.receiver,
                    spelling,
                    "cloneNode's node",
                );
                const depth = deep
                    ? spelling.convert(deep, "boolean")
                    : "false";
                return {
                    cpp: `bbl::ui_clone_node(${domEngine(spelling)}, ${node}, ${depth})`,
                    held: heldHandle("ui-element"),
                };
            },
        ],
        [
            "Element.prototype.insertAdjacentElement",
            (call, spelling) => {
                const [position, inserted] = plainArguments(
                    call,
                    spelling,
                    2,
                    2,
                );
                const target = element(
                    call.receiver,
                    spelling,
                    "insertAdjacentElement's target",
                );
                const child = element(
                    inserted,
                    spelling,
                    "insertAdjacentElement's element",
                );
                return {
                    cpp: `bbl::ir::optional_engine(bbl::ui_insert_adjacent_element(${domEngine(spelling)}, ${target}, ${spelling.string(position!)}, ${child}))`,
                    held: heldOptional("null", heldHandle("ui-element")),
                };
            },
        ],
        [
            "Node.prototype.insertBefore",
            (call, spelling) => {
                const [child, ref] = plainArguments(call, spelling, 2, 2);
                const eng = domEngine(spelling);
                const parentCpp = element(
                    call.receiver,
                    spelling,
                    "insertBefore's parent",
                );
                const childCpp = element(child, spelling, "An inserted child");
                const refCpp =
                    ref!.held === heldHandle("ui-element")
                        ? ref!.cpp
                        : optionalOf(ref!.held) &&
                            handleOf(optionalOf(ref!.held)!.value) ===
                                "ui-element"
                          ? `(${ref!.cpp}).value_or(bbl::UiElementRef{})`
                          : `[&](const bbl::ir::Value& r) -> bbl::UiElementRef { return bbl::ir::is_nullish(r) ? bbl::UiElementRef{} : bbl::ir::unbox_engine<bbl::UiElementRef>(r, "a DOM node"); }(${spelling.convert(ref!, "value")})`;
                return {
                    cpp: `bbl::ui_insert_child(${eng}, ${parentCpp}, ${childCpp}, ${refCpp})`,
                    held: heldHandle("ui-element"),
                };
            },
        ],
        [
            "Element.prototype.scrollIntoView",
            (call, spelling) => {
                const [arg] = plainArguments(call, spelling, 0, 1);
                const target = element(
                    call.receiver,
                    spelling,
                    "scrollIntoView's element",
                );
                const engine = domEngine(spelling);
                return {
                    cpp: `[&](bbl::UiElementHandle node) { bbl::ir::scroll_into_view(${engine}, node, ${optionalValue(spelling, arg)}); }(${target})`,
                    held: "void",
                };
            },
        ],
        ["ChildNode.prototype.before", insertSiblings("before")],
        ["ChildNode.prototype.after", insertSiblings("after")],
        ["ChildNode.prototype.replaceWith", insertSiblings("replaceWith")],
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
        ["ParentNode.prototype.append", appendNodes(false)],
        ["ParentNode.prototype.replaceChildren", appendNodes(true)],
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
                const [kind, attrs] = plainArguments(call, spelling, 1, 2);
                if (known(kind, spelling, "A canvas context's kind") !== "2d")
                    spelling.refuse(
                        "Retained native canvas only supports the '2d' context.",
                    );
                const elCpp = element(call.receiver, spelling, "A canvas");
                return {
                    cpp: attrs
                        ? `(static_cast<void>(${spelling.convert(attrs, "value")}), ${elCpp})`
                        : elCpp,
                    held: heldHandle("ui-element"),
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
                if (offscreen2DReceiver(spelling)) {
                    if (
                        intrinsicInterface(spelling.argument(0)) !==
                        "ImageBitmap"
                    )
                        spelling.refuse(
                            "Offscreen 2D drawImage requires an ImageBitmap source.",
                        );
                    return {
                        cpp: `bbl::pal::offscreen_canvas_draw_image(bbl::ir::offscreen_context(${receiver(call, spelling, "value")}), bbl::ir::image_bitmap(${spelling.convert(source!, "value")}), ${coordinates.map((each) => spelling.number(each)).join(", ")})`,
                        held: "void",
                    };
                }
                if (intrinsicInterface(spelling.argument(0)) === "ImageBitmap")
                    spelling.refuse(
                        "Drawing an ImageBitmap requires an OffscreenCanvas 2D context.",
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
                if (offscreen2DReceiver(spelling))
                    return {
                        cpp: `bbl::ir::offscreen_put_image_data(${receiver(call, spelling, "value")}, ${spelling.convert(image!, "value")}, ${spelling.number(dx!)}, ${spelling.number(dy!)})`,
                        held: "void",
                    };
                return {
                    cpp: `[&](const bbl::ir::Value image, double dx, double dy) { bbl::ir::PropertyCache data, width, height; bbl::ui_canvas_put_image_data(${domEngine(spelling)}, ${element(call.receiver, spelling, "A 2D context")}, bbl::ir::typed_array<bbl::js::ClampedByte>(bbl::ir::get(image, "data", data), "putImageData"), bbl::ir::to_number(bbl::ir::get(image, "width", width)), bbl::ir::to_number(bbl::ir::get(image, "height", height)), dx, dy); }(${spelling.convert(image!, "value")}, ${spelling.number(dx!)}, ${spelling.number(dy!)})`,
                    held: "void",
                };
            },
        ],
        [
            "CanvasImageData.prototype.getImageData",
            (call, spelling) => {
                if (offscreen2DReceiver(spelling)) {
                    const coords = plainArguments(call, spelling, 4, 4);
                    return {
                        cpp: `bbl::ir::offscreen_image_data(${receiver(call, spelling, "value")}, ${coords.map((arg) => spelling.number(arg)).join(", ")})`,
                        held: "value",
                    };
                }
                const [sx, sy, sw, sh] = plainArguments(call, spelling, 4, 5);
                return {
                    cpp: `[&](double sx, double sy, double sw, double sh) -> bbl::ir::Value { auto img = bbl::ui_canvas_get_image_data(${domEngine(spelling)}, ${element(call.receiver, spelling, "A 2D context")}, sx, sy, sw, sh); return bbl::ir::image_data_record(bbl::ir::typed_value(bbl::js::U8CArray(img.data.buffer())), img.width, img.height); }(${spelling.number(sx!)}, ${spelling.number(sy!)}, ${spelling.number(sw!)}, ${spelling.number(sh!)})`,
                    held: "value",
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
                    if (offscreen2DReceiver(spelling)) {
                        const ctx = receiver(call, spelling, "value");
                        if (name === "fillRect")
                            return {
                                cpp: `bbl::ir::offscreen_fill_rect(${ctx}, ${args.join(", ")})`,
                                held: "void",
                            };
                        if (name === "clearRect")
                            return {
                                cpp: `bbl::pal::retain_canvas_clear_rect(bbl::ir::offscreen_state(${ctx}), ${args.join(", ")})`,
                                held: "void",
                            };
                        spelling.refuse(
                            `Offscreen 2D ${name} is not supported.`,
                        );
                    }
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
                              cpp: `const bbl::UiElementRef node_${index} = ${element(node, spelling, "A prepended node")};`,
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
        // through the UI's focus.
        [
            "HTMLOrSVGElement.prototype.focus",
            (call, spelling) => {
                const [argument] = plainArguments(call, spelling, 0, 1);
                const options = argument && spelling.convert(argument, "value");
                const engine = domEngine(spelling);
                if (
                    spelling.receiverInterface() === "HTMLCanvasElement" &&
                    !spelling.realm()
                ) {
                    const focus = canvasFocusCpp(engine);
                    return {
                        cpp: options
                            ? `(static_cast<void>(${options}), ${focus})`
                            : focus,
                        held: "void",
                    };
                }
                const focus = (target: string): string =>
                    options
                        ? `bbl::ir::focus_element(${engine}, ${target}, ${options})`
                        : uiFocusCpp(engine, target);
                if (call.receiver?.held === "value") {
                    return {
                        cpp: `[&](const bbl::ir::Value& bbl_target) { if (const auto bbl_el = bbl::ir::engine_handle_if<bbl::UiElementRef>(bbl_target)) { ${focus("*bbl_el")}; } }(${call.receiver.cpp})`,
                        held: "void",
                    };
                }
                const target = element(
                    call.receiver,
                    spelling,
                    "A focused element",
                );
                return {
                    cpp: options
                        ? `[&](bbl::UiElementHandle bbl_target) { ${focus("bbl_target")}; }(${target})`
                        : focus(target),
                    held: "void",
                };
            },
        ],
        [
            "HTMLInputElement.prototype.setCustomValidity",
            (call, spelling) => {
                const [msg] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `(static_cast<void>(${call.receiver!.cpp}), static_cast<void>(${spelling.convert(msg!, "string")}))`,
                    held: "void",
                };
            },
        ],
        [
            "HTMLOrSVGElement.prototype.blur",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                const engine = domEngine(spelling);
                if (call.receiver?.held === "value") {
                    return {
                        cpp: `[&](const bbl::ir::Value& bbl_target) { if (const auto bbl_el = bbl::ir::engine_handle_if<bbl::UiElementRef>(bbl_target)) { bbl::ui_blur(${engine}, *bbl_el); } }(${call.receiver.cpp})`,
                        held: "void",
                    };
                }
                return {
                    cpp: `bbl::ui_blur(${engine}, ${element(call.receiver, spelling, "A blurred element")})`,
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
                        spelling.string(name!),
                    ),
                    held: "boolean",
                };
            },
        ],
        [
            "Element.prototype.getAttribute",
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                const eng = domEngine(spelling);
                return {
                    cpp: `[&](const bbl::UiElementHandle el, const std::string& attr) -> bbl::ir::Value { return bbl::ui_has_attribute(${eng}, el, attr) ? bbl::ir::Value(bbl::ui_get_attribute(${eng}, el, attr)) : bbl::ir::Value(bbl::ir::Null{}); }(${element(call.receiver, spelling, "getAttribute's element")}, ${spelling.string(name!)})`,
                    held: "value",
                };
            },
        ],
        [
            "Element.prototype.getAttributeNames",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ui_attribute_names(${domEngine(spelling)}, ${element(call.receiver, spelling, "getAttributeNames's element")})`,
                    held: { kind: "array", element: "string" },
                };
            },
        ],
        [
            "Element.prototype.toggleAttribute",
            (call, spelling) => {
                const [name, force] = plainArguments(call, spelling, 1, 2);
                const eng = domEngine(spelling);
                const forceCpp = force
                    ? force.held === "boolean"
                        ? `std::optional<bool>(${force.cpp})`
                        : `[](const bbl::ir::Value& f) -> std::optional<bool> { return f.is<bbl::ir::Undefined>() ? std::nullopt : std::optional<bool>(bbl::ir::truthy(f)); }(${spelling.convert(force, "value")})`
                    : "std::nullopt";
                return {
                    cpp: `bbl::ui_toggle_attribute(${eng}, ${element(call.receiver, spelling, "toggleAttribute's element")}, ${spelling.string(name!)}, ${forceCpp})`,
                    held: "boolean",
                };
            },
        ],
        [
            "Element.prototype.removeAttribute",
            (call, spelling) => {
                const [name] = plainArguments(call, spelling, 1, 1);
                const audio = audioElementReceiver(call, spelling);
                if (audio)
                    return {
                        cpp:
                            name!.constant?.value === "src"
                                ? webAudioMemberCall(
                                      "HTMLAudioElement",
                                      "removeAttribute",
                                  )(audio, [cppStringLiteral("src")])
                                : spelling.refuse(
                                      'An Audio element\'s attribute other than "src" is not spelled yet.',
                                  ),
                        held: "void",
                    };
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
                const rawName = spelling.argument(0);
                const attribute =
                    typeof name?.constant?.value === "string"
                        ? name.constant.value
                        : rawName
                          ? generationValue(rawName)
                          : undefined;
                if (typeof attribute === "string") {
                    // A style the reach lowered (its value known).
                    const style =
                        attribute.toLowerCase() === "style"
                            ? spelling.styleAttribute()
                            : undefined;
                    const lowerAttr = attribute.toLowerCase();
                    if (
                        style === undefined &&
                        lowerAttr !== "href" &&
                        !(
                            lowerAttr === "type" &&
                            spelling.receiverInterface() === "HTMLButtonElement"
                        ) &&
                        UI_PROJECTED_ATTRIBUTES.has(lowerAttr)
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
                }
                return {
                    cpp: uiSetAttributeCpp(
                        domEngine(spelling),
                        element(
                            call.receiver,
                            spelling,
                            "setAttribute's element",
                        ),
                        spelling.string(name!),
                        spelling.string(value!),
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
                const knownStr = (
                    operand: IntrinsicOperand | undefined,
                    index: number,
                ): string | undefined => {
                    const constant = operand?.constant?.value;
                    if (typeof constant === "string") return constant;
                    const raw = spelling.argument(index);
                    const evaluated = raw ? generationValue(raw) : undefined;
                    return typeof evaluated === "string"
                        ? evaluated
                        : undefined;
                };
                // CSSOM matches the priority ASCII case-insensitively.
                const knownPriority = knownStr(priority, 2);
                const important =
                    priority !== undefined &&
                    knownPriority?.toLowerCase() === "important";
                if (
                    priority !== undefined &&
                    !important &&
                    knownPriority !== ""
                )
                    spelling.refuse(
                        "Native UI setProperty priority requires an empty string or 'important'.",
                    );
                const knownName = knownStr(name, 0);
                if (knownName === undefined) {
                    return {
                        cpp: uiSetStylePropertyCpp(
                            domEngine(spelling),
                            element(
                                call.receiver,
                                spelling,
                                "A style declaration's element",
                            ),
                            spelling.string(name!),
                            spelling.string(value!),
                            important,
                        ),
                        held: "void",
                    };
                }
                const statements = uiStyleWrite({
                    audited: spelling.auditedStyle?.() === true,
                    engine: domEngine(spelling),
                    element: element(
                        call.receiver,
                        spelling,
                        "A style declaration's element",
                    ),
                    property: cssPropertyName(knownName),
                    known: knownStr(value, 1),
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
                if (
                    method === "getPropertyValue" &&
                    call.receiver?.held === "value"
                ) {
                    return {
                        cpp: `[&](const bbl::ir::Value& target) { bbl::ir::MethodCache c; return bbl::ir::to_string(bbl::ir::call_method(target, "getPropertyValue", c, bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(${spelling.string(name!)})})); }(${call.receiver.cpp})`,
                        held: "string",
                    };
                }
                const rawName = spelling.argument(0);
                const written =
                    typeof name?.constant?.value === "string"
                        ? name.constant.value
                        : rawName
                          ? generationValue(rawName)
                          : undefined;
                if (typeof written !== "string") {
                    return {
                        cpp: spell(
                            domEngine(spelling),
                            element(
                                call.receiver,
                                spelling,
                                "A style declaration's element",
                            ),
                            spelling.string(name!),
                        ),
                        held: "string",
                    };
                }
                const css = cssPropertyName(written);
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
        [
            "getComputedStyle",
            (call, spelling) => {
                const [target] = plainArguments(call, spelling, 1, 2);
                const engineCpp = domEngine(spelling);
                const elCpp = element(
                    target,
                    spelling,
                    "getComputedStyle's element",
                );
                const props = [
                    "display",
                    "opacity",
                    "visibility",
                    "zIndex",
                    "transform",
                    "fontFamily",
                    "fontSize",
                    "fontWeight",
                    "fontStyle",
                    "color",
                    "backgroundColor",
                    "position",
                    "pointerEvents",
                    "overflow",
                    "width",
                    "height",
                    "boxSizing",
                    ...["Top", "Right", "Bottom", "Left"].flatMap((side) => [
                        `padding${side}`,
                        `border${side}Width`,
                    ]),
                ];
                // CSSStyleDeclaration is live. Eagerly reading every exposed key
                // also makes a Window flush layout for each newly requested key.
                const getters = props
                    .map(
                        (name) =>
                            `bbl::ir::define_accessor(style, "${name}", reader("${cssStylePropertyName(name)}"), {});`,
                    )
                    .join(" ");
                return {
                    cpp: [
                        "[&](bbl::Engine& eng, bbl::UiElementRef el) {",
                        "auto style = bbl::ir::make_literal();",
                        "const auto reader = [&](std::string_view key) {",
                        "return bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(",
                        "std::tuple<bbl::Engine*, bbl::UiElementRef, std::string_view>{&eng, el, key},",
                        "[](auto& env, bbl::ir::Value, bbl::ir::Args args) {",
                        "auto [engine, element, name] = env;",
                        "if (!name.empty()) return bbl::ir::Value(bbl::ui_computed_style(*engine, element, name));",
                        "const auto prop = args.size() ? bbl::ir::to_string(args[0]) : std::string{};",
                        "return bbl::ir::Value(bbl::ui_computed_style(*engine, element, prop));",
                        "}))); };",
                        getters,
                        "bbl::ir::PropertyCache cache;",
                        'bbl::ir::define(style, "getPropertyValue", reader({}), cache);',
                        `return style; }(${engineCpp}, ${elCpp})`,
                    ].join(" "),
                    held: "value",
                };
            },
        ],
        ["DOMTokenList.prototype.add", classList("add")],
        ["DOMTokenList.prototype.remove", classList("remove")],
        ["DOMTokenList.prototype.toggle", classList("toggle")],
        [
            "DOMTokenList.prototype.contains",
            (call, spelling) => {
                const [token] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ui_has_class(${domEngine(spelling)}, ${element(call.receiver, spelling, "A class list's element")}, ${spelling.string(token!)})`,
                    held: "boolean",
                };
            },
        ],
    ];
}

/** The document's roots (`document.body`), each its native document part. */
export const IR_DOCUMENT_ROOTS: ReadonlyMap<string, "Html" | "Head" | "Body"> =
    new Map([
        ["document.documentElement", "Html"],
        ["document.head", "Head"],
        ["document.body", "Body"],
    ]);

const typedArrayElementTypes = [...TYPED_ARRAY_KINDS.keys()].map(
    (name) => [name, typedArrayClassElementCpp(name)!] as const,
);
const typedArrayClasses = typedArrayElementTypes.map(
    ([name, element]) =>
        [name, `bbl::ir::detail::TypedClass<${element}>::table`] as const,
);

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
    [
        "ResizeObserver",
        (spelling) => {
            if (!spelling.realm())
                return spelling.refuse(
                    "A ResizeObserver outside an application realm is not spelled yet.",
                );
            return {
                cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Class cls{"ResizeObserver", nullptr, {}, {}, [](bbl::ir::Args args) -> bbl::ir::Value { return bbl::ir::box_engine(bbl::pal::create_resize_observer(bbl::ir::void_callback(args.size() > 0 ? args[0] : bbl::ir::Value()))); }, {}}; return bbl::ir::class_value(cls); }())`,
                held: "value",
            };
        },
    ],
    // The focused element (`ui_active_element`).
    [
        "document.activeElement",
        (spelling) => ({
            cpp: `bbl::ui_active_element(${domEngine(spelling)})`,
            held: heldHandle("ui-element"),
        }),
    ],
    // The document's visibility, on the engine its `visibilitychange` runs on (`documentVisibilityCpp`).
    ...(["hidden", "visibilityState"] as const).map(
        (
            property,
        ): [
            string,
            (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined,
        ] => [
            `document.${property}`,
            (spelling) => {
                const engine = spelling.engine();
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
    ...(
        Object.keys(WEB_STORAGE_AREAS) as (keyof typeof WEB_STORAGE_AREAS)[]
    ).map(
        (
            area,
        ): [
            string,
            (spelling: IntrinsicSpelling) => SpelledIntrinsic | undefined,
        ] => [
            area,
            () => {
                const areaCpp = WEB_STORAGE_AREAS[area].cpp;
                return {
                    cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"getItem", "setItem", "removeItem", "clear", "key", "length"}); const auto store = ${areaCpp}; return bbl::ir::make_object(shape, {bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple{store}, [](auto& env, bbl::ir::Value, bbl::ir::Args args) -> bbl::ir::Value { const auto found = std::get<0>(env)->get_item(args.size() > 0 ? bbl::ir::to_string(args[0]) : std::string{}); return found.has_value() ? bbl::ir::Value(found.value()) : bbl::ir::Value(bbl::js::Null{}); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple{store}, [](auto& env, bbl::ir::Value, bbl::ir::Args args) -> bbl::ir::Value { std::get<0>(env)->set_item(args.size() > 0 ? bbl::ir::to_string(args[0]) : std::string{}, args.size() > 1 ? bbl::ir::to_string(args[1]) : std::string{}); return bbl::ir::Value(); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple{store}, [](auto& env, bbl::ir::Value, bbl::ir::Args args) -> bbl::ir::Value { std::get<0>(env)->remove_item(args.size() > 0 ? bbl::ir::to_string(args[0]) : std::string{}); return bbl::ir::Value(); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::Value(); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::Value(bbl::js::Null{}); }))), bbl::ir::Value(0.0)}); }())`,
                    held: "value",
                };
            },
        ],
    ),
    [
        "navigator.platform",
        (spelling) => ({
            cpp:
                spelling.engine() || spelling.realm()
                    ? "bbl::native_platform()"
                    : 'std::string("Native")',
            held: "string",
        }),
    ],
    [
        "navigator.language",
        (spelling) => ({
            cpp:
                spelling.engine() || spelling.realm()
                    ? "bbl::preferred_language()"
                    : 'std::string("en-US")',
            held: "string",
        }),
    ],
    ["performance.memory", () => ({ cpp: "bbl::ir::Value()", held: "value" })],
    [
        "screen.width",
        (spelling) => ({
            cpp: spelling.realm()
                ? "bbl::pal::window_screen_metrics().width"
                : "1920.0",
            held: "number",
        }),
    ],
    [
        "screen.height",
        (spelling) => ({
            cpp: spelling.realm()
                ? "bbl::pal::window_screen_metrics().height"
                : "1080.0",
            held: "number",
        }),
    ],
    [
        "screen.availWidth",
        (spelling) => ({
            cpp: spelling.realm()
                ? "bbl::pal::window_screen_metrics().available_width"
                : "1920.0",
            held: "number",
        }),
    ],
    [
        "screen.availHeight",
        (spelling) => ({
            cpp: spelling.realm()
                ? "bbl::pal::window_screen_metrics().available_height"
                : "1080.0",
            held: "number",
        }),
    ],
    [
        "screen.colorDepth",
        (spelling) => ({
            cpp: spelling.realm()
                ? "bbl::pal::window_screen_metrics().color_depth"
                : "24.0",
            held: "number",
        }),
    ],
    [
        "screen.pixelDepth",
        (spelling) => ({
            cpp: spelling.realm()
                ? "bbl::pal::window_screen_metrics().color_depth"
                : "24.0",
            held: "number",
        }),
    ],
    [
        "navigator.userAgent",
        () => ({
            cpp: 'std::string("Mozilla/5.0 (Native) BabylonLite")',
            held: "string",
        }),
    ],
    ["navigator.deviceMemory", () => ({ cpp: "8.0", held: "number" })],
    ["navigator.keyboard", () => ({ cpp: "bbl::ir::Value()", held: "value" })],
    [
        "navigator.userAgentData",
        () => ({ cpp: "bbl::ir::Value()", held: "value" }),
    ],
    [
        "GPUAdapter",
        (spelling) =>
            spelling.realm()
                ? { cpp: "bbl::ir::gpu_adapter_interface()", held: "value" }
                : spelling.refuse(
                      "GPUAdapter outside an application realm is not spelled yet.",
                  ),
    ],
    [
        "navigator.gpu",
        () => ({ cpp: "bbl::ir::navigator_gpu()", held: "value" }),
    ],
    [
        "navigator.clipboard",
        (spelling) => {
            const writeBody =
                spelling.realm() && !spelling.workerModule()
                    ? `bbl::ir::promise_void(bbl::pal::window_clipboard_write(bbl::ir::to_string(bbl::ir::argument(args, 0))))`
                    : `bbl::ir::promise_resolve(bbl::ir::Value())`;
            return {
                cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"writeText", "readText"}); return bbl::ir::make_object(shape, {bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, [[maybe_unused]] bbl::ir::Args args) -> bbl::ir::Value { return ${writeBody}; }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::promise_resolve(bbl::ir::Value(std::string{})); })))}); }())`,
                held: "value",
            };
        },
    ],
    [
        "navigator",
        (spelling) => {
            const hasPal = Boolean(spelling.engine() || spelling.realm());
            const platform = hasPal
                ? "bbl::native_platform()"
                : 'std::string("Native")';
            const lang = hasPal
                ? "bbl::preferred_language()"
                : 'std::string("en-US")';
            const cores = hasPal ? "bbl::logical_processor_count()" : "1.0";
            const touch = hasPal ? "bbl::max_touch_points()" : "0.0";
            const writeBody =
                spelling.realm() && !spelling.workerModule()
                    ? `bbl::ir::promise_void(bbl::pal::window_clipboard_write(bbl::ir::to_string(bbl::ir::argument(args, 0))))`
                    : `bbl::ir::promise_resolve(bbl::ir::Value())`;
            return {
                cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Shape& clip_shape = bbl::ir::Shape::literal({"writeText", "readText"}); static const bbl::ir::Shape& nav_shape = bbl::ir::Shape::literal({"platform", "userAgent", "language", "languages", "hardwareConcurrency", "maxTouchPoints", "onLine", "userAgentData", "gpu", "clipboard"}); const std::string lang = ${lang}; const auto gpu = bbl::ir::navigator_gpu(); const auto clip = bbl::ir::make_object(clip_shape, {bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, [[maybe_unused]] bbl::ir::Args args) -> bbl::ir::Value { return ${writeBody}; }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::promise_resolve(bbl::ir::Value(std::string{})); })))}); return bbl::ir::make_object(nav_shape, {bbl::ir::Value(${platform}), bbl::ir::Value(std::string("Mozilla/5.0 (Native) BabylonLite")), bbl::ir::Value(lang), bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(lang)}), bbl::ir::Value(${cores}), bbl::ir::Value(${touch}), bbl::ir::Value(true), bbl::ir::Value(), gpu, clip}); }())`,
                held: "value",
            };
        },
    ],
    [
        "location",
        (spelling) => {
            const loc = spelling.runtimeLocation();
            const searchCpp = loc ? loc.search : 'std::string("")';
            const hrefCpp = loc ? loc.href : 'std::string("about:blank")';
            const reloadBody =
                spelling.realm() && !spelling.workerModule()
                    ? "bbl::pal::window_location_reload(); return bbl::ir::Value();"
                    : "return bbl::ir::Value();";
            return {
                cpp: `[&]() -> bbl::ir::Value { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"href", "search", "hash", "pathname", "origin", "protocol", "host", "hostname", "port", "toString", "reload"}); const std::string href = ${hrefCpp}; const std::string search = ${searchCpp}; return bbl::ir::make_object(shape, {bbl::ir::Value(href), bbl::ir::Value(search), bbl::ir::Value(std::string("")), bbl::ir::Value(std::string("/")), bbl::ir::Value(std::string("http://localhost")), bbl::ir::Value(std::string("http:")), bbl::ir::Value(std::string("localhost")), bbl::ir::Value(std::string("localhost")), bbl::ir::Value(std::string("")), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple{href}, [](auto& env, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::Value(std::get<0>(env)); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { ${reloadBody} })))}); }()`,
                held: "value",
            };
        },
    ],
    [
        "document.fullscreenElement",
        (spelling) => ({
            cpp:
                spelling.realm() && !spelling.workerModule()
                    ? `([]() -> bbl::ir::Value { if (const auto el = bbl::pal::window_fullscreen_element()) return bbl::ir::box_engine(*el); return bbl::ir::Value(bbl::js::Null{}); }())`
                    : "bbl::ir::Value(bbl::js::Null{})",
            held: "value",
        }),
    ],
    [
        "document",
        (spelling) => {
            if (spelling.workerModule())
                return spelling.refuse("A worker does not have a document.");
            const engine = spelling.engine();
            return {
                cpp: engine
                    ? `bbl::ir::document_object(${engine})`
                    : "bbl::ir::standalone_document()",
                held: "value",
            };
        },
    ],
    [
        "performance",
        () => ({
            cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"now", "timeOrigin"}); return bbl::ir::make_object(shape, {bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::Value(${PERFORMANCE_MILLISECONDS_CPP}); }))), bbl::ir::Value(${PERFORMANCE_TIME_ORIGIN_CPP})}); }())`,
            held: "value",
        }),
    ],
    [
        "screen",
        () => ({
            cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"width", "height", "availWidth", "availHeight", "colorDepth", "pixelDepth"}); return bbl::ir::make_object(shape, {bbl::ir::Value(1920.0), bbl::ir::Value(1080.0), bbl::ir::Value(1920.0), bbl::ir::Value(1080.0), bbl::ir::Value(24.0), bbl::ir::Value(24.0)}); }())`,
            held: "value",
        }),
    ],
    ...typedArrayClasses.map(
        ([name, table]): [string, () => SpelledIntrinsic] => [
            name,
            () => ({ cpp: `bbl::ir::class_value(${table})`, held: "value" }),
        ],
    ),
    ["isSecureContext", () => ({ cpp: "true", held: "boolean" })],
    ["crossOriginIsolated", () => ({ cpp: "false", held: "boolean" })],
    [
        "ArrayBuffer",
        () => ({
            cpp: "bbl::ir::class_value(bbl::ir::array_buffer_class)",
            held: "value",
        }),
    ],
    [
        "Object.prototype",
        () => ({
            cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"hasOwnProperty", "toString", "valueOf", "propertyIsEnumerable"}); return bbl::ir::make_object(shape, {bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value self, bbl::ir::Args args) -> bbl::ir::Value { return bbl::ir::Value(bbl::ir::has_own(self, bbl::ir::to_string(args.size() > 0 ? args[0] : bbl::ir::Value()))); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value self, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::Value(bbl::ir::object_to_string(self)); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value self, bbl::ir::Args) -> bbl::ir::Value { return self; }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value self, bbl::ir::Args args) -> bbl::ir::Value { return bbl::ir::Value(bbl::ir::has_own(self, bbl::ir::to_string(args.size() > 0 ? args[0] : bbl::ir::Value()))); })))}); }())`,
            held: "value",
        }),
    ],
    ["requestIdleCallback", () => ({ cpp: "bbl::ir::Value()", held: "value" })],
    [
        "Symbol.iterator",
        () => ({
            cpp: "bbl::ir::Value(bbl::js::Symbol::iterator())",
            held: "value",
        }),
    ],
    [
        "AudioContext",
        () => ({
            cpp: `([]() -> bbl::ir::Value { static const bbl::ir::Class cls{"AudioContext", nullptr, {}, {}, [](bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::box_engine<bbl::pal::AudioContextHandle>(bbl::pal::audio_create_context()); }, {}}; return bbl::ir::class_value(cls); }())`,
            held: "value",
        }),
    ],
    [
        "AudioContext.prototype",
        (spelling) => ({
            cpp:
                spelling.engine() || spelling.realm()
                    ? "bbl::ir::audio_context_prototype()"
                    : "bbl::ir::make_literal()",
            held: "value",
        }),
    ],
    [
        "navigator.mediaDevices",
        (spelling) => ({
            cpp:
                spelling.engine() || spelling.realm()
                    ? "bbl::ir::navigator_media_devices()"
                    : "bbl::ir::Value()",
            held: "value",
        }),
    ],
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
    // Memoize `listenerFunction` by local (`callbackFunction` on a local depends
    // only on the local) so the single program walk below never re-walks local
    // initializers per read.
    const localResolved = new Map<object, IrFunction | undefined>();
    const resolveLocal = (
        expr: IrExpression & { kind: "local" },
    ): IrFunction | undefined => {
        if (localResolved.has(expr.local)) return localResolved.get(expr.local);
        const fn = listenerFunction(expr);
        localResolved.set(expr.local, fn);
        return fn;
    };
    // Map each field name holding a record listener to those listeners so a
    // single program walk checks every listener at once.
    const listenersByField = new Map<string, Set<IrFunction>>();
    for (const argument of listenerArguments) {
        if (argument.kind !== "property") continue;
        const listener = listenerFunction(argument);
        if (!listener || !recordListeners.has(listener)) continue;
        let set = listenersByField.get(argument.name);
        if (!set) {
            set = new Set();
            listenersByField.set(argument.name, set);
        }
        set.add(listener);
    }
    // Single pass over the program to mark every record listener used anywhere
    // other than as a listener argument: called by name, called as a method on
    // a field holding it, or read through a local or listener field outside
    // listener arguments and stores.
    const elsewhereListeners = new Set<IrFunction>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "call") {
                if (
                    expression.callee.kind === "function" &&
                    recordListeners.has(expression.callee.function)
                )
                    elsewhereListeners.add(expression.callee.function);
                else if (expression.callee.kind === "method") {
                    const matched = listenersByField.get(
                        expression.callee.name,
                    );
                    if (matched)
                        for (const listener of matched)
                            elsewhereListeners.add(listener);
                }
            }
            if (!listenerArguments.has(expression) && !stores.has(expression)) {
                if (expression.kind === "local") {
                    const resolved = resolveLocal(expression);
                    if (resolved && recordListeners.has(resolved))
                        elsewhereListeners.add(resolved);
                } else if (
                    expression.kind === "property" &&
                    listenerFields.has(expression.name)
                ) {
                    const resolved = listenerFunction(expression);
                    if (resolved && recordListeners.has(resolved))
                        elsewhereListeners.add(resolved);
                }
            }
        });
    const served = new Set<ts.Node>();
    for (const listener of recordListeners) {
        if (elsewhereListeners.has(listener)) continue;
        const use = eventParameterUse(listener, program);
        if (!use || (use.async && use.methods.length > 0)) continue;
        for (const node of use.methodCalls) served.add(node);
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

/** The Audio element a call is made on, spelled; undefined for another receiver. */
function audioElementReceiver(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
): string | undefined {
    const held = call.receiver?.held;
    return held && handleOf(optionalOf(held)?.value ?? held) === "audio-element"
        ? receiver(call, spelling, heldHandle("audio-element"))
        : undefined;
}

/** A realm's retained video element (`ui_video_*`): its engine and its handle. */
function videoElementReceiver(
    call: IntrinsicCall,
    spelling: IntrinsicSpelling,
): string | undefined {
    const held = call.receiver?.held;
    return spelling.realm() &&
        !spelling.workerModule() &&
        held &&
        handleOf(optionalOf(held)?.value ?? held) === "ui-element" &&
        spelling.receiverInterface() === "HTMLVideoElement"
        ? `${domEngine(spelling)}, ${element(call.receiver, spelling, "A video")}`
        : undefined;
}

/** An Audio element's media event listener (`audio_element_add_listener`). */
function audioElementListener(
    call: IntrinsicCall,
    audio: string,
    name: string,
    removing: boolean,
    spelling: IntrinsicSpelling,
): SpelledIntrinsic {
    const event = AUDIO_ELEMENT_EVENTS[name];
    const [, listener] = call.arguments;
    if (
        !event ||
        call.arguments.length !== 2 ||
        (!removing && listener!.functionParameters !== 0)
    )
        return spelling.refuse(
            `An Audio element's listener other than a ${Object.keys(AUDIO_ELEMENT_EVENTS).join(", ")} one of a program function declaring no parameter is not spelled yet.`,
        );
    const type = `bbl::pal::AudioElementEvent::${event}`;
    return {
        cpp: `[&](const bbl::ir::Value& listener) { bbl::pal::audio_element_${
            removing
                ? `remove_listener(${audio}, ${type}, bbl::ir::listener_identity(listener), false)`
                : `add_listener(${audio}, ${type}, bbl::ir::listener_identity(listener), bbl::ir::void_callback(listener), false, false)`
        }; }(${spelling.convert(listener!, "value")})`,
        held: "void",
    };
}

/** Structural listener interfaces may receive a DOM target or a program object.
 * Feature reach and emission must make the same choice, including optional receivers. */
export function structuralListenerName(
    call: IrExpression,
    host: EngineFacts | undefined,
): string | undefined {
    if (
        !(host?.realm || host?.engine) ||
        call.kind !== "call" ||
        call.optional ||
        call.callee.kind !== "method" ||
        call.arguments.length < 2 ||
        call.arguments.length > 3 ||
        call.arguments.some((arg) => arg.spread)
    )
        return undefined;
    const name = `EventTarget.prototype.${call.callee.name}`;
    return ELEMENT_LISTENER_CHANGES.has(name) ? name : undefined;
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
    const resolveTarget = (
        call: Parameters<Speller>[0],
        spelling: IntrinsicSpelling,
        surface: string | undefined,
    ): {
        readonly targetCpp: string;
        readonly param: string;
        readonly arg: string;
        readonly dynamic: boolean;
    } => {
        if (surface)
            return {
                targetCpp: "bbl::DomEventTarget::canvas()",
                param: "",
                arg: "",
                dynamic: false,
            };
        const receiverInner = call.receiver
            ? (optionalOf(call.receiver.held)?.value ?? call.receiver.held)
            : undefined;
        if (
            call.receiver &&
            receiverInner &&
            handleOf(receiverInner) === "ui-element"
        )
            return {
                targetCpp: "bbl::DomEventTarget::node(element)",
                param: "const bbl::UiElementHandle element, ",
                arg: `${element(call.receiver, spelling, "A DOM listener's target")}, `,
                dynamic: false,
            };
        if (call.receiver?.held === "value")
            return {
                targetCpp: "dom_target",
                param: "const bbl::ir::Value raw_target, ",
                arg: `${receiver(call, spelling, "value")}, `,
                dynamic: true,
            };
        return spelling.refuse(
            "A DOM listener's target is not a DOM element the IR holds.",
        );
    };
    /** The call a program's object with the method is given, then `after`. */
    const programObjectCall = (
        target: string,
        methodName: string,
        jsMethodArgs: string,
        after = "",
    ): string => {
        const method = cppStringLiteral(methodName);
        return `if (bbl::ir::is_program_object(${target}) && bbl::ir::has_property(${target}, bbl::ir::Value(std::string(${method})))) { bbl::ir::MethodCache cache; static_cast<void>(bbl::ir::call_method(${target}, ${method}, cache, bbl::js::Array<bbl::ir::Value>{${jsMethodArgs}})); ${after}}`;
    };
    const dynamicTargetPrelude = (
        engine: string,
        methodName: string,
        jsMethodArgs: string,
        nativeListener = false,
    ): string =>
        `${nativeListener ? "" : `${programObjectCall("raw_target", methodName, jsMethodArgs, "return; ")} `}const auto dom_target = bbl::ir::require_event_target(${engine}, raw_target); `;
    const listenerTail = (params: {
        readonly addBody: string;
        readonly removeBody: string;
        readonly engineCpp: string;
        readonly eventTypeValueCpp: string;
        readonly methodName: string;
        readonly options: IntrinsicOperand | undefined;
        readonly dynamicOptions: boolean;
        readonly resolvedTarget: { readonly dynamic: boolean };
        readonly removing: boolean;
        readonly nativeListener?: boolean;
        readonly spelling: IntrinsicSpelling;
    }): {
        readonly body: string;
        readonly extraParam: string;
        readonly extraArg: string;
    } => {
        const {
            addBody,
            removeBody,
            engineCpp,
            eventTypeValueCpp,
            methodName,
            options,
            dynamicOptions,
            resolvedTarget,
            removing,
            nativeListener = false,
            spelling,
        } = params;
        const needsSignal =
            !removing &&
            (dynamicOptions || listenerHasSignal(options, spelling));
        const passOptionsParam =
            dynamicOptions ||
            (!nativeListener &&
                resolvedTarget.dynamic &&
                options !== undefined);
        const coreBody = needsSignal
            ? `bbl::ir::with_optional_abort_signal(${passOptionsParam ? "listener_options" : options ? spelling.convert(options, "value") : ""}, [&] { ${addBody}; }, [=, &engine = ${engineCpp}] { ${removeBody}; })`
            : addBody;
        const prelude = resolvedTarget.dynamic
            ? dynamicTargetPrelude(
                  engineCpp,
                  methodName,
                  [
                      eventTypeValueCpp,
                      "listener",
                      ...(passOptionsParam ? ["listener_options"] : []),
                  ].join(", "),
                  nativeListener,
              )
            : "";
        return {
            body: `${prelude}${coreBody}`,
            extraParam: passOptionsParam
                ? ", const bbl::ir::Value listener_options"
                : "",
            extraArg: passOptionsParam
                ? `, ${spelling.convert(options!, "value")}`
                : "",
        };
    };
    const listen =
        (removing: boolean): Speller =>
        (call, spelling) => {
            const [type, listener, options] = plainArguments(
                call,
                spelling,
                2,
                3,
            );
            const methodName = removing
                ? "removeEventListener"
                : "addEventListener";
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
                const resolvedTarget = resolveTarget(call, spelling, surface);
                const engineCpp = surface ?? domEngine(spelling);
                const targetCpp = resolvedTarget.targetCpp;
                const possibleTypes = type?.possible?.();
                const allStrings =
                    possibleTypes !== undefined &&
                    possibleTypes.length > 0 &&
                    possibleTypes.every(
                        (v): v is string => typeof v === "string",
                    );
                const needsKey =
                    !allStrings ||
                    possibleTypes.some((v) => v === "keydown" || v === "keyup");
                const needsPtr =
                    !allStrings ||
                    possibleTypes.some((v) => v !== "keydown" && v !== "keyup");
                let dynamicOptions = false;
                const resolveOpts = (passive: string) => {
                    const resolved = knownListenerOptions(
                        options,
                        passive,
                        (message) => spelling.refuse(message),
                        spelling,
                    );
                    if (resolved.dynamic) dynamicOptions = true;
                    return resolved;
                };
                const changePtr = needsPtr
                    ? domListenerChangeCpp(
                          engineCpp,
                          targetCpp,
                          "event_type",
                          "pointer",
                          removing,
                          listenerCallback(
                              "pointer",
                              listener,
                              removing,
                              spelling,
                          ),
                          resolveOpts,
                          true,
                      )
                    : undefined;
                const changeKey = needsKey
                    ? domListenerChangeCpp(
                          engineCpp,
                          targetCpp,
                          "event_type",
                          "keyboard",
                          removing,
                          listenerCallback(
                              "keyboard",
                              listener,
                              removing,
                              spelling,
                          ),
                          resolveOpts,
                          true,
                      )
                    : undefined;
                const addExpr =
                    changeKey && changePtr
                        ? `if (event_type == "keydown" || event_type == "keyup") { static_cast<void>(${changeKey.add}); } else { static_cast<void>(${changePtr.add}); }`
                        : `static_cast<void>(${(changeKey ?? changePtr)!.add});`;
                const removeExpr =
                    changeKey && changePtr
                        ? `if (event_type == "keydown" || event_type == "keyup") { static_cast<void>(${changeKey.remove}); } else { static_cast<void>(${changePtr.remove}); }`
                        : `static_cast<void>(${(changeKey ?? changePtr)!.remove});`;
                const tail = listenerTail({
                    addBody: addExpr,
                    removeBody: removeExpr,
                    engineCpp,
                    eventTypeValueCpp: "bbl::ir::Value(event_type)",
                    methodName,
                    options,
                    dynamicOptions,
                    resolvedTarget,
                    removing,
                    spelling,
                });
                const typeCpp = spelling.convert(type!, "string");
                return {
                    cpp: `[&](${resolvedTarget.param}const std::string event_type, const bbl::ir::Value listener${tail.extraParam}) { ${tail.body}; }(${resolvedTarget.arg}${typeCpp}, ${spelling.convert(listener!, "value")}${tail.extraArg})`,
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
            const audio = audioElementReceiver(call, spelling);
            if (audio)
                return audioElementListener(
                    call,
                    audio,
                    name,
                    removing,
                    spelling,
                );
            const elementFamily = elementListenerFamily(name);
            if (!elementFamily) {
                const receiverIface = spelling.receiverInterface();
                if (
                    (name === "load" || name === "error") &&
                    (receiverIface === "HTMLImageElement" ||
                        receiverIface === "HTMLVideoElement" ||
                        receiverIface === "HTMLElement" ||
                        receiverIface === "Element")
                ) {
                    const discardOpts = options
                        ? `static_cast<void>(${spelling.convert(options, "value")}); `
                        : "";
                    return {
                        cpp: uiElementLoadErrorListenerCpp(
                            domEngine(spelling),
                            element(
                                call.receiver,
                                spelling,
                                "A DOM listener's target",
                            ),
                            name,
                            spelling.convert(listener!, "value"),
                            removing,
                            discardOpts,
                        ),
                        held: "void",
                    };
                }
                const methodArgs = [
                    spelling.convert(type!, "value"),
                    spelling.convert(listener!, "value"),
                    ...(options ? [spelling.convert(options, "value")] : []),
                ].join(", ");
                const programTarget = (otherwise: string): string =>
                    `[&](const bbl::ir::Value target) { ${programObjectCall("target", methodName, methodArgs)}${otherwise} }(${receiver(call, spelling, "value")})`;
                const mediaOrRecorderEvent =
                    receiverIface === "MediaRecorder" ||
                    receiverIface === "HTMLMediaElement" ||
                    receiverIface === "HTMLVideoElement" ||
                    name === "dataavailable" ||
                    name === "stop" ||
                    name === "ended" ||
                    name === "loadeddata" ||
                    name === "canplay" ||
                    name === "play" ||
                    name === "pause" ||
                    name === "timeupdate" ||
                    name === "error";
                if (mediaOrRecorderEvent) {
                    return {
                        cpp: programTarget(""),
                        held: "void",
                    };
                }
                const windowDom = domTargetChange(
                    call,
                    spelling,
                    removing,
                    "window",
                );
                if (windowDom) {
                    return {
                        cpp: programTarget(
                            ` else if (target == bbl::ir::window_object()) { ${windowDom.cpp}; } else { throw bbl::js::NamedError("TypeError", "Expected a Window listener target."); }`,
                        ),
                        held: "void",
                    };
                }
                return spelling.refuse(
                    `A DOM listener for '${name}' on an element is not spelled yet.`,
                );
            }
            const family = elementFamily;
            const surface = spelling.surfaceCanvasEngine();
            const resolvedTarget = resolveTarget(call, spelling, surface);
            const useNativeListener =
                !removing && listener?.nativeCallback !== undefined;
            const callback = listenerCallback(
                family,
                listener,
                removing,
                spelling,
                useNativeListener,
            );
            let dynamicOptions = false;
            const change = domListenerChangeCpp(
                surface ?? domEngine(spelling),
                resolvedTarget.targetCpp,
                name,
                family,
                removing,
                callback,
                (passive) => {
                    const resolved = knownListenerOptions(
                        options,
                        passive,
                        (message) => spelling.refuse(message),
                        spelling,
                    );
                    if (resolved.dynamic) dynamicOptions = true;
                    return resolved;
                },
                false,
                useNativeListener ? "listener_id" : undefined,
            );
            // The element and the listener evaluate once, in order.
            const tail = listenerTail({
                addBody: `static_cast<void>(${change.add})`,
                removeBody: `static_cast<void>(${change.remove})`,
                engineCpp: surface ?? domEngine(spelling),
                eventTypeValueCpp: `bbl::ir::Value(std::string(${cppStringLiteral(name)}))`,
                methodName,
                options,
                dynamicOptions,
                resolvedTarget,
                removing,
                nativeListener: useNativeListener,
                spelling,
            });
            if (useNativeListener) {
                const params = [
                    ...(resolvedTarget.param
                        ? [resolvedTarget.param.replace(/,\s*$/, "")]
                        : []),
                    ...(tail.extraParam
                        ? [tail.extraParam.replace(/^,\s*/, "")]
                        : []),
                ].join(", ");
                const args = [
                    ...(resolvedTarget.arg
                        ? [resolvedTarget.arg.replace(/,\s*$/, "")]
                        : []),
                    ...(tail.extraArg
                        ? [tail.extraArg.replace(/^,\s*/, "")]
                        : []),
                ].join(", ");
                return {
                    cpp: `[&](${params}) { const std::size_t listener_id = bbl::js::next_callback_identity(); ${tail.body}; }(${args})`,
                    held: "void",
                };
            }
            return {
                cpp: `[&](${resolvedTarget.param}const bbl::ir::Value listener${tail.extraParam}) { ${tail.body}; }(${resolvedTarget.arg}${spelling.convert(listener!, "value")}${tail.extraArg})`,
                held: "void",
            };
        };
    // A method of the event record a reading listener received
    // (`eventReadingListener`), during its dispatch.
    const method =
        (name: string): Speller =>
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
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
                cpp: `[&](const bbl::UiElementHandle element) { return ${operation}(bbl::dom_target_value(${engine}, bbl::DomEventTarget::node(element)), ${spelling.convert(id!, "number")}); }(${target})`,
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
    const postMessage: Speller = (call, spelling) => {
        const [message, transfer] = plainArguments(call, spelling, 1, 2);
        const target = call.receiver
            ? receiver(call, spelling, "value")
            : spelling.workerModule()
              ? "bbl::ir::box_engine(bbl::ir::WorkerGlobal{})"
              : spelling.refuse(
                    "postMessage without a receiver outside a worker module is not spelled yet.",
                );
        return {
            cpp: `bbl::ir::post_message(${target}, ${spelling.convert(message!, "value")}, ${optionalValue(spelling, transfer)})`,
            held: "void",
        };
    };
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
        ["Worker.prototype.postMessage", postMessage],
        ["DedicatedWorkerGlobalScope.prototype.postMessage", postMessage],
        ["postMessage", postMessage],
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
        [
            "MessageChannel",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: "bbl::pal::create_message_channel()",
                    held: heldHandle("message-channel"),
                };
            },
        ],
        ["MessagePort.prototype.postMessage", postMessage],
        [
            "MessagePort.prototype.close",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `(${receiver(call, spelling, heldHandle("message-port"))})->close()`,
                    held: "void",
                };
            },
        ],
        [
            "MessagePort.prototype.start",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `(${receiver(call, spelling, heldHandle("message-port"))})->start()`,
                    held: "void",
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
    useNative = false,
): string {
    if (
        !removing &&
        listener?.functionParameters !== undefined &&
        listener.functionParameters > 1
    )
        spelling.refuse(
            "A DOM listener other than a program function declaring at most its event is not spelled yet.",
        );
    const hidden = removing ? undefined : listener?.hiddenEvent;
    if (hidden === "other")
        spelling.refuse(
            "A DOM listener whose type hides a parameter other than a boolean it only tests is not spelled yet.",
        );
    if (hidden === "tested boolean") {
        // An event in a boolean's place is true to what tests it.
        const event = domListenerEventCpp(family);
        return useNative && listener?.nativeCallback
            ? listener.nativeCallback({
                  params: [{ type: event, name: "event" }],
                  args: [{ cpp: "true", held: "boolean" }],
              })
            : `bbl::ir::event_reading_listener<std::remove_cvref_t<${event}>>(listener, [](const auto&) { return bbl::ir::Value(true); })`;
    }
    if (useNative && !removing && listener?.nativeCallback) {
        if (listener.functionParameters === 0)
            return listener.nativeCallback({
                params: [{ type: domListenerEventCpp(family), name: "event" }],
                args: [],
            });
        const use =
            listener.eventUse ??
            (isRecordEventFamily(family)
                ? passedEventUse(family)
                : spelling.refuse(
                      "A DOM listener doing other than reading members of its event and calling its methods is not spelled yet.",
                  ));
        return eventReadingListener(
            family,
            use,
            spelling.engine(),
            (message) => spelling.refuse(message),
            listener.nativeCallback({
                params: [{ type: "bbl::ir::Value", name: "event" }],
                args: [{ cpp: "event", held: "value" }],
            }),
        );
    }
    return removing || listener?.functionParameters === 0
        ? `bbl::ir::event_listener<std::remove_cvref_t<${domListenerEventCpp(family)}>>(listener)`
        : eventReadingListener(
              family,
              listener?.eventUse ??
                  (isRecordEventFamily(family)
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
): { capture: string; once: string; passive: string; dynamic?: true } {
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
        let hasDynamic = false;
        for (let i = 0; i < obj.layout.fields.length; i++) {
            const name = obj.layout.fields[i]!.name;
            if (name === "signal") continue;
            if (name !== "capture" && name !== "once" && name !== "passive") {
                hasDynamic = true;
                continue;
            }
            const val = generationValue(obj.fields[i]!);
            if (typeof val === "boolean") flags[name] = String(val);
            else if (val === UNKNOWN_AT_GENERATION) hasDynamic = true;
            else if (val !== undefined)
                refuse(`A DOM listener's ${name} option is a boolean.`);
        }
        if (!hasDynamic) return flags;
    }
    return {
        capture: "bbl::ir::listener_option_capture(listener_options)",
        once: "bbl::ir::listener_option_once(listener_options)",
        passive: `bbl::ir::listener_option_passive(listener_options, ${passiveDefault})`,
        dynamic: true,
    };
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
    nativeCallbackCpp?: string,
): string {
    if (!isRecordEventFamily(family))
        return refuse(
            `A ${family} listener reading its event is not spelled yet.`,
        );
    if (use.async && use.methods.length > 0)
        refuse(
            "An async DOM listener calling its event's methods, which may run after the dispatch, is not spelled yet.",
        );
    const convert = eventRecordCpp(
        family,
        use,
        `A ${family} listener`,
        refuse,
        engine,
    );
    return nativeCallbackCpp
        ? `bbl::ir::native_event_reading_listener<${recordEventCpp(family)}>(${nativeCallbackCpp}, ${convert})`
        : `bbl::ir::event_reading_listener<${recordEventCpp(family)}>(listener, ${convert})`;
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
    identityExpr = "bbl::ir::listener_identity(listener)",
): { readonly add: string; readonly remove: string } {
    const prefix = `${engine}, ${target}, ${rawNameExpr ? name : cppStringLiteral(name)}`;
    const chosen = flags(`bbl::dom_listener_passive_default(${prefix})`);
    const off = domListenerOffCpp(family, prefix, identityExpr, chosen.capture);
    const on = domListenerOnCpp(family, prefix, identityExpr, callback, chosen);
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
    const useNative = !removing && listener?.nativeCallback !== undefined;
    // A removal's listener is a program function too, its identity.
    const callback = listenerCallback(
        domFamily,
        listener,
        removing,
        spelling,
        useNative,
    );
    let dynamicOptions = false;
    const change = domListenerChangeCpp(
        engine,
        `bbl::DomEventTarget::${target}()`,
        named as string,
        domFamily,
        removing,
        callback,
        (passive) => {
            const resolved = knownListenerOptions(
                options,
                passive,
                (message) => spelling.refuse(message),
                spelling,
            );
            if (resolved.dynamic) dynamicOptions = true;
            return resolved;
        },
        false,
        useNative ? "listener_id" : undefined,
    );
    const needsSignal =
        !removing && (dynamicOptions || listenerHasSignal(options, spelling));
    const body = needsSignal
        ? `bbl::ir::with_optional_abort_signal(${dynamicOptions ? "listener_options" : options ? spelling.convert(options, "value") : ""}, [&] { static_cast<void>(${change.add}); }, [=] { static_cast<void>(${change.remove}); })`
        : `static_cast<void>(${change.add})`;
    const extraParam = dynamicOptions
        ? ", const bbl::ir::Value listener_options"
        : "";
    const extraArg = dynamicOptions
        ? `, ${spelling.convert(options!, "value")}`
        : "";
    if (useNative) {
        const param = dynamicOptions
            ? "const bbl::ir::Value listener_options"
            : "";
        const arg = dynamicOptions ? spelling.convert(options!, "value") : "";
        return {
            cpp: `[&](${param}) { const std::size_t listener_id = bbl::js::next_callback_identity(); ${body}; }(${arg})`,
            held: "void",
        };
    }
    return {
        cpp: `[&](const bbl::ir::Value listener${extraParam}) { ${body}; }(${spelling.convert(listener!, "value")}${extraArg})`,
        held: "void",
    };
}

/**
 * `window.addEventListener(type, listener)`: a listener of a named DOM
 * family (`windowDomListenerFamily`) on the window, on the program's
 * engine, as an element's is; in an application realm, the window's error
 * and rejection reports (`window_on_application_error`) and its custom
 * events (`on_dom_custom`), each listener a function the call creates,
 * called with its error record or the original constructed event.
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
        if (
            (known === "error" || known === "unhandledrejection") &&
            spelling.realm()
        ) {
            const [, listener] = plainArguments(call, spelling, 2, 3);
            const rejection = known === "unhandledrejection";
            return {
                cpp: `[&](const bbl::ir::Value listener) { bbl::pal::window_off_application_error(${rejection}, bbl::ir::listener_identity(listener)); }(${spelling.convert(listener!, "value")})`,
                held: "void",
            };
        }
        return spelling.refuse(
            "A window listener's removal other than of a DOM listener family's is not spelled yet.",
        );
    };
    const add: Speller = (call, spelling) => {
        const firstKnown = call.arguments[0]?.constant?.value;
        if (spelling.workerModule() && firstKnown === "message") {
            const [, listener] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::add_message_listener(bbl::ir::box_engine(bbl::ir::WorkerGlobal{}), ${spelling.convert(listener!, "value")})`,
                held: "void",
            };
        }
        const dom = domChange(call, spelling, false);
        if (dom) return dom;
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
        const isAppError = name === "error" || name === "unhandledrejection";
        if (
            !isAppError &&
            (listener.closureParameters === undefined ||
                listener.closureParameters > 1)
        )
            spelling.refuse(
                "A window listener other than a function the call creates, declaring at most its event, is not spelled yet.",
            );
        const engine = domEngine(spelling);
        const nativeCb = listener.nativeCallback;
        const identity = nativeCb
            ? "listener_id"
            : "bbl::ir::listener_identity(listener)";
        let addition: string;
        if (name === "error" || name === "unhandledrejection") {
            const rejection = name === "unhandledrejection";
            const cb = nativeCb
                ? `bbl::ir::native_application_error_listener<bbl::pal::ApplicationErrorEvent>(${nativeCb({ params: [{ type: "bbl::ir::Value", name: "event" }], args: [{ cpp: "event", held: "value" }] })}, ${rejection})`
                : `bbl::ir::application_error_listener<bbl::pal::ApplicationErrorEvent>(listener, ${rejection})`;
            addition = `bbl::pal::window_on_application_error(${rejection}, ${identity}, ${cb}, false)`;
        } else if (domListenerFamily(name) === "custom")
            addition = nativeCb
                ? `bbl::on_dom_custom(${engine}, bbl::DomEventTarget::window(), ${cppStringLiteral(name)}, ${identity}, bbl::ir::native_custom_event_listener<bbl::PlatformCustomEvent>(${nativeCb({ params: [{ type: "bbl::ir::Value", name: "event" }], args: [{ cpp: "event", held: "value" }] })}), false, false)`
                : customListenerChangeCpp(engine, "window", name, false);
        else
            return spelling.refuse(
                `A window listener for '${name}' is not spelled yet.`,
            );
        if (nativeCb)
            return {
                cpp: `[&]() { const std::size_t listener_id = bbl::js::next_callback_identity(); static_cast<void>(${addition}); }()`,
                held: "void",
            };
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
 * `listener` (`on_dom_custom`), or its removal by the listener's identity.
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
            if (
                name === "fullscreenchange" &&
                spelling.realm() &&
                !spelling.workerModule()
            ) {
                const identity = "bbl::ir::listener_identity(listener)";
                const cb =
                    "bbl::js::Callback<void()>(bbl::ir::ProgramCallback<>{listener})";
                const off = `bbl::pal::window_off_fullscreen_change(${identity})`;
                const on = `bbl::pal::window_on_fullscreen_change(${identity}, ${cb}, false)`;
                const body =
                    !removing && options
                        ? `bbl::ir::with_optional_abort_signal(${spelling.convert(options, "value")}, [&] { ${on}; }, [=] { ${off}; })`
                        : removing
                          ? off
                          : on;
                return {
                    cpp: `[&](const bbl::ir::Value listener) { ${body}; }(${spelling.convert(listener!, "value")})`,
                    held: "void",
                };
            }
            if (name === "fullscreenchange" || name === "fullscreenerror") {
                return {
                    cpp: `(static_cast<void>(${spelling.convert(listener!, "value")})${options ? `, static_cast<void>(${spelling.convert(options, "value")})` : ""})`,
                    held: "void",
                };
            }
            // The document's visibility is its own engine's; the pointer
            // lock the engine the program creates holds.
            const nativeDocCb = !removing
                ? listener?.nativeCallback
                : undefined;
            const channel =
                name === "visibilitychange"
                    ? {
                          engine: spelling.engine(),
                          name: "visibility_change",
                          callback: nativeDocCb
                              ? nativeDocCb({
                                    params: [{ type: "bool", name: "hidden" }],
                                    args: [],
                                })
                              : "bbl::js::Callback<void(bool)>(bbl::ir::ProgramCallback<bool>{listener})",
                      }
                    : name === "pointerlockchange"
                      ? {
                            engine: spelling.programEngine(),
                            name: "pointer_lock_change",
                            callback: nativeDocCb
                                ? nativeDocCb({
                                      params: [],
                                      args: [],
                                  })
                                : "bbl::js::Callback<void()>(bbl::ir::ProgramCallback<>{listener})",
                        }
                      : spelling.refuse(
                            `A document listener for '${String(name)}' is not spelled yet.`,
                        );
            if (
                listener?.functionParameters !== undefined &&
                listener.functionParameters > 0
            )
                spelling.refuse(
                    "A document listener other than a program function declaring no parameter is not spelled yet.",
                );
            const engine =
                channel.engine ??
                spelling.refuse(
                    "A DOM operation in a program without its engine is not spelled yet.",
                );
            const identity = nativeDocCb
                ? "listener_id"
                : "bbl::ir::listener_identity(listener)";
            const off = `bbl::off_${channel.name}(${engine}, ${identity})`;
            const on = `bbl::on_${channel.name}(${engine}, ${identity}, ${channel.callback})`;
            const body =
                !removing && options
                    ? `bbl::ir::with_optional_abort_signal(${spelling.convert(options, "value")}, [&] { ${on}; }, [=] { ${off}; })`
                    : removing
                      ? off
                      : on;
            if (nativeDocCb)
                return {
                    cpp: `[&]() { const std::size_t listener_id = bbl::js::next_callback_identity(); ${body}; }()`,
                    held: "void",
                };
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
        [
            "HTMLImageElement.prototype.decode",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                const image = element(
                    call.receiver,
                    spelling,
                    "An image's decode",
                );
                // Outside a realm an image is decoded as its source is set.
                return {
                    cpp: spelling.realm()
                        ? `bbl::ir::promise_void(bbl::ui_decode_image(${domEngine(spelling)}, ${image}))`
                        : `(static_cast<void>(${image}), bbl::ir::promise_resolve())`,
                    held: "value",
                };
            },
        ],
        ...(["observe", "unobserve", "disconnect"] as const).map(
            (method): [string, Speller] => [
                `ResizeObserver.prototype.${method}`,
                (call, spelling) => {
                    const receiverCpp = call.receiver
                        ? spelling.convert(call.receiver, "value")
                        : spelling.refuse(
                              "A ResizeObserver method takes its observer.",
                          );
                    if (method === "disconnect") {
                        plainArguments(call, spelling, 0, 0);
                        return {
                            cpp: `[&](const bbl::ir::Value target) { if (bbl::ir::is_program_object(target)) { bbl::ir::MethodCache cache; static_cast<void>(bbl::ir::call_method(target, "disconnect", cache, bbl::js::Array<bbl::ir::Value>{})); } else { bbl::ir::unbox_engine<std::shared_ptr<bbl::pal::ResizeObserver>>(target, "a ResizeObserver")->disconnect(); } }(${receiverCpp})`,
                            held: "void",
                        };
                    }
                    const [observed] = plainArguments(call, spelling, 1, 1);
                    const observedElement = element(
                        observed,
                        spelling,
                        "A resize observation's target",
                        "Resize observation requires a retained Window element.",
                    );
                    return {
                        cpp: `[&](const bbl::ir::Value target) { if (bbl::ir::is_program_object(target)) { bbl::ir::MethodCache cache; static_cast<void>(bbl::ir::call_method(target, "${method}", cache, bbl::js::Array<bbl::ir::Value>{${spelling.convert(observed!, "value")}})); } else { bbl::ir::unbox_engine<std::shared_ptr<bbl::pal::ResizeObserver>>(target, "a ResizeObserver")->${method}(${observedElement}); } }(${receiverCpp})`,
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
    receiver: IrExpression | undefined,
    args: readonly IrArgument[],
    checker: ts.TypeChecker,
): readonly Feature[] {
    if (abortListenerCall(name, receiver)) return ["platform:web-objects"];
    if (
        name === "createImageBitmap" &&
        intrinsicInterface(args[0]?.value) !== "ImageData"
    )
        return ["browser:image-bitmap"];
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
/** The DOM library type, including a nullable context after a guard. */
export function intrinsicInterface(
    value: IrExpression | undefined,
): string | undefined {
    if (!value) return undefined;
    const [type, ...others] = presentMembers(value.type);
    return type && !others.length ? libraryName(type) : undefined;
}

/** An abort signal's listener change, spelled by the web platform's header (`WEB_HEADER`). */
export function abortListenerCall(
    name: string,
    receiver: IrExpression | undefined,
): boolean {
    return (
        ELEMENT_LISTENER_CHANGES.has(name) &&
        intrinsicInterface(receiver) === "AbortSignal"
    );
}

const webFileRow = bodyHeaderRow(IR_WEB_FILES_HEADER, [
    "platform:web-objects",
    "browser:file",
]);

const OFFSCREEN_2D = "OffscreenCanvasRenderingContext2D";

/** HTML and offscreen contexts share the Canvas* mixin declarations. */
export function offscreen2DCall(
    name: string,
    receiver: IrExpression | undefined,
): boolean {
    return (
        name.startsWith("Canvas") &&
        intrinsicInterface(receiver) === OFFSCREEN_2D
    );
}

/** Whether the spelled call's receiver is an offscreen 2D context. */
function offscreen2DReceiver(spelling: IntrinsicSpelling): boolean {
    return spelling.receiverInterface() === OFFSCREEN_2D;
}

function offscreenRows(): NativeIntrinsicRow[] {
    const row = bodyHeaderRow(IR_CANVAS_HEADER);
    return [
        row("ImageData", (call, spelling) => {
            const [first, second, third] = plainArguments(call, spelling, 2, 3);
            return {
                cpp: `bbl::ir::make_image_data(${spelling.convert(first!, "value")}, ${spelling.number(second!)}, ${optionalValue(spelling, third)})`,
                held: "value",
            };
        }),
        row("OffscreenCanvas", (call, spelling) => {
            const [w, h] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::make_offscreen_canvas(${spelling.number(w!)}, ${spelling.number(h!)})`,
                held: "value",
            };
        }),
        row("OffscreenCanvas.prototype.getContext", (call, spelling) => {
            const [kind, settings] = plainArguments(call, spelling, 1, 2);
            if (kind?.constant?.value !== "2d")
                spelling.refuse(
                    "OffscreenCanvas.getContext requires the known context '2d'.",
                );
            return {
                cpp: `bbl::ir::offscreen_context_2d(${receiver(call, spelling, "value")}, ${optionalValue(spelling, settings)})`,
                held: "value",
            };
        }),
        row(
            "OffscreenCanvas.prototype.convertToBlob",
            (call, spelling) => {
                const [settings] = plainArguments(call, spelling, 0, 1);
                return {
                    cpp: `bbl::ir::offscreen_blob(${receiver(call, spelling, "value")}, ${optionalValue(spelling, settings)})`,
                    held: "value",
                };
            },
            ["platform:web-objects", "image:canvas-encode"],
        ),
        row("createImageBitmap", (call, spelling) => {
            const args = plainArguments(call, spelling, 1, 6);
            const cropped = args.length >= 5;
            if (args.length === 3 || args.length === 4)
                spelling.refuse(
                    "createImageBitmap requires a complete crop rectangle.",
                );
            const source = spelling.convert(args[0]!, "value");
            const options = optionalValue(spelling, args[cropped ? 5 : 1]);
            const kind = intrinsicInterface(spelling.argument(0));
            if (kind === "Blob" || kind === "File") {
                if (cropped)
                    spelling.refuse(
                        "Cropping an encoded Blob is not supported.",
                    );
                return {
                    cpp: `bbl::ir::bitmap_from_blob(${source}, ${options})`,
                    held: "value",
                };
            }
            if (kind !== "ImageData")
                spelling.refuse(
                    "createImageBitmap requires ImageData or a Blob.",
                );
            const crop = cropped
                ? `bbl::pal::ImageBitmapSourceRect{${args
                      .slice(1, 5)
                      .map((a) => spelling.number(a))
                      .join(", ")}}`
                : "std::nullopt";
            return {
                cpp: `bbl::ir::bitmap_from_data(${source}, ${crop}, ${options})`,
                held: "value",
            };
        }),
        row("ImageBitmap.prototype.close", (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::image_bitmap(${receiver(call, spelling, "value")}).close()`,
                held: "void",
            };
        }),
    ];
}

function svgGeometryRows(): NativeIntrinsicRow[] {
    const row = bodyHeaderRow("ir_dom_geometry.hpp");
    return [
        row(
            "SVGGraphicsElement.prototype.getScreenCTM",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::ir::screen_matrix(bbl::ui_svg_screen_ctm(${domEngine(spelling)}, ${element(call.receiver, spelling, "getScreenCTM's element")}))`,
                    held: "value",
                };
            },
            ["ui:rml"],
        ),
        row(
            "SVGSVGElement.prototype.createSVGPoint",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `(static_cast<void>(${element(call.receiver, spelling, "createSVGPoint's svg")}), bbl::ir::point_record(bbl::js::dom_point_origin()))`,
                    held: "value",
                };
            },
            ["ui:rml"],
        ),
        row("DOMPointReadOnly.prototype.matrixTransform", (call, spelling) => {
            const [matrix] = plainArguments(call, spelling, 0, 1);
            const type = intrinsicInterface(spelling.argument(0));
            if (matrix && type !== "DOMMatrix" && type !== "DOMMatrixReadOnly")
                spelling.refuse(
                    "matrixTransform requires a 2D DOMMatrix or no argument.",
                );
            return {
                cpp: `bbl::ir::transform_point(${receiver(call, spelling, "value")}, ${optionalValue(spelling, matrix)})`,
                held: "value",
            };
        }),
        row("DOMMatrixReadOnly.prototype.inverse", (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::inverse_matrix(${receiver(call, spelling, "value")})`,
                held: "value",
            };
        }),
    ];
}

function indexedDbRows(): NativeIntrinsicRow[] {
    const row = bodyHeaderRow("ir_indexed_db.hpp", [
        "platform:web-objects",
        "storage:indexeddb",
    ]);
    const method = (
        name: string,
        helper: string,
        arity: number,
        held: "value" | "void" = "value",
    ) =>
        row(name, (call, spelling) => {
            const args = plainArguments(call, spelling, arity, arity);
            const values = [
                receiver(call, spelling, "value"),
                ...args.map((arg) => spelling.convert(arg, "value")),
            ];
            return { cpp: `bbl::ir::${helper}(${values.join(", ")})`, held };
        });
    const namedStore = (name: string, helper: string) =>
        row(name, (call, spelling) => {
            const [store] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::${helper}(${receiver(call, spelling, "value")}, ${spelling.string(store!)})`,
                held: "value",
            };
        });
    return [
        row("indexedDB.open", (call, spelling) => {
            const [name, version] = plainArguments(call, spelling, 1, 2);
            return {
                cpp: `bbl::ir::idb_open(${spelling.string(name!)}, ${optionalValue(spelling, version)})`,
                held: "value",
            };
        }),
        method("IDBDatabase.prototype.close", "idb_close", 0, "void"),
        namedStore(
            "IDBDatabase.prototype.createObjectStore",
            "idb_create_object_store",
        ),
        row("IDBDatabase.prototype.transaction", (call, spelling) => {
            const [stores, mode] = plainArguments(call, spelling, 1, 2);
            return {
                cpp: `bbl::ir::idb_transaction(${receiver(call, spelling, "value")}, ${spelling.convert(stores!, "value")}, ${optionalValue(spelling, mode)})`,
                held: "value",
            };
        }),
        namedStore("IDBTransaction.prototype.objectStore", "idb_object_store"),
        method("IDBObjectStore.prototype.get", "idb_store_get", 1),
        method("IDBObjectStore.prototype.put", "idb_store_put", 2),
        method("IDBObjectStore.prototype.delete", "idb_store_delete", 1),
        method(
            "IDBObjectStore.prototype.openCursor",
            "idb_store_open_cursor",
            0,
        ),
        method(
            "IDBCursor.prototype.continue",
            "idb_cursor_continue",
            0,
            "void",
        ),
    ];
}

/** Constructed DOM events and their synchronous dispatch share the PAL's owned payload. */
function syntheticEventRows(): NativeIntrinsicRow[] {
    const row = bodyHeaderRow("ir_synthetic_events.hpp", [
        "platform:web-objects",
        "input:dom",
        "ui:rml",
        "data:json",
    ]);
    const constructors = {
        Event: "Event",
        KeyboardEvent: "Event",
        MouseEvent: "Mouse",
        PointerEvent: "Pointer",
        WheelEvent: "Wheel",
    };
    return [
        ...Object.entries(constructors).map(([name, kind]) =>
            row(name, (call, spelling) => {
                const [type, init] = plainArguments(call, spelling, 1, 2);
                return {
                    cpp: `bbl::ir::make_synthetic_event(${spelling.string(type!)}, ${optionalValue(spelling, init)}, bbl::DomInputEventKind::${kind}, ${name === "KeyboardEvent"}, ${constructedEventFieldsCpp(name)})`,
                    held: "value",
                };
            }),
        ),
        ...[...DISPATCH_CUSTOM_EVENTS.values()].map(({ name, target }) =>
            row(name, (call, spelling) => {
                const [type, init] = plainArguments(call, spelling, 1, 2);
                const event = type!.constant?.value;
                if (typeof event !== "string" || !isCustomDomEventName(event))
                    return spelling.refuse(
                        "A dispatched CustomEvent's type is a custom event name generation knows.",
                    );
                return {
                    cpp: `bbl::ir::dispatch_custom_event(${domEngine(spelling)}, bbl::DomEventTarget::${target}(), ${cppStringLiteral(event)}, ${optionalValue(spelling, init)})`,
                    held: "boolean",
                };
            }),
        ),
        // Another event than a CustomEvent the call constructs, made elsewhere or of another kind.
        ...[...DISPATCH_CUSTOM_EVENTS].map(([name, { target }]) =>
            row(name, (call, spelling) => {
                const [event] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::ir::dispatch_event(${domEngine(spelling)}, bbl::DomEventTarget::${target}(), ${spelling.convert(event!, "value")})`,
                    held: "boolean",
                };
            }),
        ),
        row("EventTarget.prototype.dispatchEvent", (call, spelling) => {
            const [event] = plainArguments(call, spelling, 1, 1);
            const surface = spelling.surfaceCanvasEngine();
            const target = surface
                ? "bbl::DomEventTarget::canvas()"
                : receiver(call, spelling, "value");
            return {
                cpp: `bbl::ir::dispatch_event(${surface ?? domEngine(spelling)}, ${target}, ${spelling.convert(event!, "value")})`,
                held: "boolean",
            };
        }),
    ];
}

const NATIVE_INTRINSIC_ROWS: readonly NativeIntrinsicRow[] = [
    {
        name: "structuredClone",
        spell: dynamicFunction("structured_clone", 1, 2, "value"),
        features: [],
        bodyHeader: "ir_clone.hpp",
    },
    ...syntheticEventRows(),
    ...indexedDbRows(),
    ...offscreenRows(),
    ...svgGeometryRows(),

    {
        name: "HTMLCanvasElement.prototype.toDataURL",
        features: ["ui:rml", "image:canvas-encode"],
        spell(call, spelling) {
            const [type, quality] = plainArguments(call, spelling, 0, 2);
            if (spelling.engineCanvasReceiver() || spelling.surfaceClientBox())
                spelling.refuse(
                    "toDataURL requires a retained 2D canvas, not an engine surface.",
                );
            const canvas = element(call.receiver, spelling, "A canvas");
            const mime = type ? spelling.string(type) : "std::nullopt";
            // Canvas accepts only a number as the quality hint, without coercion.
            const hint = !quality
                ? "std::nullopt"
                : quality.held === "number"
                  ? quality.cpp
                  : `[](const bbl::ir::Value& v) -> std::optional<double> { if (const auto* n = v.get_if<double>()) return *n; return std::nullopt; }(${spelling.convert(quality, "value")})`;
            return {
                cpp: `bbl::ui_canvas_to_data_url(${domEngine(spelling)}, ${canvas}, ${mime}, ${hint})`,
                held: "string",
            };
        },
    },
    ...webDataRows(),
    ...webStreamRows(),
    ...objectUrlRows(),
    ...mediaStreamRows(),
    ...webAudioRows(),
    ...localeRows(),
];

/** The window listener rows' names, whose features each call's type decides. */
const WINDOW_LISTENER_NAMES: ReadonlySet<string> = new Set(
    WINDOW_LISTENER_ROWS.map(([name]) => name),
);

/** The IR runtime header each intrinsic needs (`bblite/<header>`). */
export const IR_INTRINSIC_HEADERS: ReadonlyMap<string, string> = new Map([
    ...NATIVE_INTRINSIC_ROWS.flatMap((row): [string, string][] =>
        row.header ? [[row.name, row.header]] : [],
    ),
    ...["GPUAdapter", "navigator", "navigator.gpu"].map(
        (name): [string, string] => [name, "ir_gpu_adapter.hpp"],
    ),
]);

export const IR_BODY_HEADERS: ReadonlyMap<string, string> = new Map(
    NATIVE_INTRINSIC_ROWS.flatMap((row): [string, string][] =>
        row.bodyHeader ? [[row.name, row.bodyHeader]] : [],
    ),
);

/** The features an intrinsic's native operations need, reached where it is called. */
export const INTRINSIC_FEATURES: ReadonlyMap<string, readonly Feature[]> =
    new Map([
        ...[
            ...UI_ROWS.map(([name]) => name),
            ...IR_DOCUMENT_ROOTS.keys(),
            "document.activeElement",
            "HTMLTableRowElement.prototype.insertCell",
            "HTMLTableElement.prototype.createTBody",
            "HTMLTableElement.prototype.createTHead",
            "HTMLTableSectionElement.prototype.insertRow",
            "Element.prototype.requestFullscreen",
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
        ...WEB_STORAGE_ROWS.map(([name]): [string, readonly Feature[]] => [
            name,
            [WEB_STORAGE_AREAS[webStorageArea(name)].feature],
        ]),
        ["localStorage", ["storage:local"]],
        ["sessionStorage", ["storage:session"]],
        ["JSON.parse", ["data:json"]],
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

/** How a locale option is read: `grouping` is `useGrouping`, a boolean or a name. */
type LocaleOptionKind = "string" | "number" | "boolean" | "grouping";

const LOCALE_OPTION_READS: Readonly<Record<LocaleOptionKind, string>> = {
    string: "bbl::ir::to_string(v)",
    number: "bbl::ir::to_number(v)",
    boolean: "bbl::ir::truthy(v)",
    grouping:
        "v.is<bool>() ? bbl::pal::grouping_option(bbl::ir::unbox<bool>(v)) : bbl::pal::grouping_option(bbl::ir::to_string(v))",
};

const DIGIT_OPTIONS = {
    minimumIntegerDigits: "number",
    minimumFractionDigits: "number",
    maximumFractionDigits: "number",
    minimumSignificantDigits: "number",
    maximumSignificantDigits: "number",
} as const;

/** The options each `pal_locale.hpp` struct reads, by their ECMA-402 names. */
const LOCALE_OPTIONS = {
    NumberFormatOptions: {
        localeMatcher: "string",
        style: "string",
        ...DIGIT_OPTIONS,
        useGrouping: "grouping",
    },
    CollationOptions: {
        numeric: "boolean",
        sensitivity: "string",
        usage: "string",
        localeMatcher: "string",
        collation: "string",
        caseFirst: "string",
        ignorePunctuation: "boolean",
    },
    PluralRulesOptions: {
        localeMatcher: "string",
        type: "string",
        ...DIGIT_OPTIONS,
    },
    ListFormatOptions: {
        localeMatcher: "string",
        type: "string",
        style: "string",
    },
    DateTimeFormatOptions: {
        localeMatcher: "string",
        weekday: "string",
        era: "string",
        year: "string",
        month: "string",
        day: "string",
        hour: "string",
        minute: "string",
        second: "string",
        hour12: "boolean",
        timeZone: "string",
    },
} as const satisfies Readonly<
    Record<string, Readonly<Record<string, LocaleOptionKind>>>
>;

/** How a native array's or typed array's elements are held, read by index. */
export function indexedElements(kind: Held): Held | undefined {
    return (
        elementsOf(kind) ?? (typedOf(kind) !== undefined ? "number" : undefined)
    );
}

/** The numbers a variant of arrays and typed arrays holds whichever it is, read and stored in place. */
export function variantNumbers(kind: Held): Held | undefined {
    const variant = variantOf(kind);
    return variant?.absent === "none" &&
        variant.members.every((member) => indexedElements(member) === "number")
        ? "number"
        : undefined;
}

/** The `pal_locale.hpp` options a call gives; one absent keeps the platform's default. */
function localeOptions(
    type: keyof typeof LOCALE_OPTIONS,
    options: IntrinsicOperand | undefined,
    spelling: IntrinsicSpelling,
): string {
    const native = `bbl::pal::${type}`;
    if (!options) return `${native}{}`;
    const kinds: Readonly<Record<string, LocaleOptionKind>> =
        LOCALE_OPTIONS[type];
    const reads = Object.entries(kinds).map(([name, kind]) => {
        return `if (const auto v = bbl::ir::get(o, "${name}"); !v.is<bbl::ir::Undefined>()) r.${snakeCase(name)} = ${LOCALE_OPTION_READS[kind]};`;
    });
    return `[](const bbl::ir::Value& o) { ${native} r{}; if (!bbl::ir::is_nullish(o)) { ${reads.join(" ")} } return r; }(${spelling.convert(options, "value")})`;
}

/** The locales a call requests: one tag, a list of them or none. */
function requestedLocales(
    locale: IntrinsicOperand | undefined,
    spelling: IntrinsicSpelling,
): string {
    if (!locale) return "std::vector<std::string>{}";
    const optional = optionalOf(locale.held);
    const given =
        optional?.absent === "undefined" ? optional.value : locale.held;
    return given === "string" || elementsOf(given) === "string"
        ? `bbl::pal::requested_locales(${locale.cpp})`
        : `[](const bbl::ir::Value& loc) -> std::vector<std::string> { if (loc.is<bbl::ir::Undefined>()) return {}; if (loc.is<std::string>()) return {bbl::ir::to_string(loc)}; std::vector<std::string> out; for (const auto& item : bbl::ir::collect(loc)) out.push_back(bbl::ir::to_string(item)); return out; }(${spelling.convert(locale, "value")})`;
}

/**
 * The `Intl` objects and the locale methods of strings, numbers and dates: the
 * platform ICU (`pal_locale.hpp`), its formatters held as values (`box_engine`).
 */
function localeRows(): NativeIntrinsicRow[] {
    const features: readonly Feature[] = ["data:locale"];
    /** `make(locales, options)` for the locale and options `call` ends with. */
    const made = (
        make: string,
        type: keyof typeof LOCALE_OPTIONS,
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
    ): string => {
        const [locale, options] = plainArguments(call, spelling, 0, 2);
        return `bbl::pal::${make}(${requestedLocales(locale, spelling)}, ${localeOptions(type, options, spelling)})`;
    };
    const constructor = (
        name: string,
        make: string,
        type: keyof typeof LOCALE_OPTIONS,
    ): NativeIntrinsicRow => ({
        name: `Intl.${name}`,
        features,
        spell: (call, spelling) => ({
            cpp: `bbl::ir::box_engine(${made(make, type, call, spelling)})`,
            held: "value",
        }),
    });
    const formatter = (
        name: string,
        call: IntrinsicCall,
        spelling: IntrinsicSpelling,
    ): string =>
        `bbl::ir::unbox_engine<bbl::pal::${name}>(${receiver(call, spelling, "value")}, "an Intl.${name}")`;
    const letterCase = (name: string, upper: boolean): NativeIntrinsicRow => ({
        name: `String.prototype.${name}`,
        features,
        spell: (call, spelling) => {
            const [locale] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: `bbl::pal::locale_string_case(${receiver(call, spelling, "string")}, ${requestedLocales(locale, spelling)}, ${upper})`,
                held: "string",
            };
        },
    });
    const dateText = (
        name: string,
        components: "date" | "time" | "all",
    ): NativeIntrinsicRow => ({
        name: `Date.prototype.${name}`,
        features,
        spell: (call, spelling) => {
            const [locale, options] = plainArguments(call, spelling, 0, 2);
            return {
                cpp: `bbl::pal::format_date_time(bbl::ir::date_of(${receiver(call, spelling, "value")}), ${requestedLocales(locale, spelling)}, ${localeOptions("DateTimeFormatOptions", options, spelling)}, bbl::pal::DateTimeComponents::${components})`,
                held: "string",
            };
        },
    });
    return [
        constructor(
            "NumberFormat",
            "make_number_format",
            "NumberFormatOptions",
        ),
        constructor("Collator", "make_collator", "CollationOptions"),
        constructor("PluralRules", "make_plural_rules", "PluralRulesOptions"),
        constructor("ListFormat", "make_list_format", "ListFormatOptions"),
        letterCase("toLocaleLowerCase", false),
        letterCase("toLocaleUpperCase", true),
        dateText("toLocaleDateString", "date"),
        dateText("toLocaleTimeString", "time"),
        dateText("toLocaleString", "all"),
        {
            name: "NumberFormat.prototype.format",
            features,
            spell: (call, spelling) => {
                const [value] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::pal::number_format_format(${formatter("NumberFormat", call, spelling)}, ${spelling.number(value!)})`,
                    held: "string",
                };
            },
        },
        {
            name: "Number.prototype.toLocaleString",
            features,
            spell: (call, spelling) => {
                const value = numberReceiver(call, spelling, "toLocaleString");
                return {
                    cpp: `bbl::pal::number_format_format(${made("make_number_format", "NumberFormatOptions", call, spelling)}, ${value})`,
                    held: "string",
                };
            },
        },
        {
            name: "String.prototype.localeCompare",
            features,
            spell: (call, spelling) => {
                const [that, locale, options] = plainArguments(
                    call,
                    spelling,
                    1,
                    3,
                );
                return {
                    cpp: `bbl::pal::compare_strings(${receiver(call, spelling, "string")}, ${spelling.string(that!)}, ${requestedLocales(locale, spelling)}, ${localeOptions("CollationOptions", options, spelling)})`,
                    held: "number",
                };
            },
        },
        {
            name: "String.prototype.normalize",
            features,
            spell: (call, spelling) => {
                const [form] = plainArguments(call, spelling, 0, 1);
                const formCpp = form
                    ? form.held === "string"
                        ? form.cpp
                        : `[](const bbl::ir::Value& f) -> std::string { return f.is<bbl::ir::Undefined>() ? std::string("NFC") : bbl::ir::to_string(f); }(${spelling.convert(form, "value")})`
                    : 'std::string("NFC")';
                return {
                    cpp: `bbl::pal::normalize_string(${receiver(call, spelling, "string")}, ${formCpp})`,
                    held: "string",
                };
            },
        },
        {
            name: "Collator.prototype.compare",
            features,
            spell: (call, spelling) => {
                const [left, right] = plainArguments(call, spelling, 2, 2);
                return {
                    cpp: `bbl::pal::collator_compare(${formatter("Collator", call, spelling)}, ${spelling.string(left!)}, ${spelling.string(right!)})`,
                    held: "number",
                };
            },
        },
        {
            name: "PluralRules.prototype.select",
            features,
            spell: (call, spelling) => {
                const [value] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::pal::plural_rules_select(${formatter("PluralRules", call, spelling)}, ${spelling.number(value!)})`,
                    held: "string",
                };
            },
        },
        {
            name: "ListFormat.prototype.format",
            features,
            spell: (call, spelling) => {
                const [list] = plainArguments(call, spelling, 1, 1);
                const items =
                    elementsOf(list!.held) === "string"
                        ? list!.cpp
                        : `[](const bbl::ir::Value& items) { bbl::js::Array<std::string> out; for (const auto& item : bbl::ir::collect(items)) out.push_back(bbl::ir::to_string(item)); return out; }(${spelling.convert(list!, "value")})`;
                return {
                    cpp: `bbl::pal::list_format_format(${formatter("ListFormat", call, spelling)}, ${items})`,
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
            if (extra.length === 0 && callback?.nativeCallback)
                return {
                    cpp: `bbl::ir::set_timer_callback(${callback.nativeCallback({ params: [], args: [] })}, ${optionalValue(spelling, delay)}, ${repeat})`,
                    held: "number",
                };
            return {
                cpp: `bbl::ir::set_timer(${spelling.convert(callback!, "value")}, ${optionalValue(spelling, delay)}, {${extra.map((argument) => spelling.convert(argument, "value")).join(", ")}}, ${repeat})`,
                held: "number",
            };
        };
    // A native callback's shape as each promise operation calls it; a
    // handler held dynamically goes through the dynamic helper.
    const VALUE_PARAMETER = "const bbl::ir::Value&";
    const REACTION_SPEC: NativeCallbackSpec = {
        params: [{ type: VALUE_PARAMETER, name: "arg0" }],
        args: [{ cpp: "arg0", held: "value" }],
        result: "value",
    };
    const dynamicThen = dynamicFunction("promise_then", 0, 2, "value", "value");
    const dynamicCatch = dynamicFunction(
        "promise_catch",
        0,
        1,
        "value",
        "value",
    );
    const dynamicFinally = dynamicFunction(
        "promise_finally",
        0,
        1,
        "value",
        "value",
    );
    const isBoxablePromiseElement = (elem: Held): boolean =>
        elem === "number" ||
        elem === "string" ||
        elem === "boolean" ||
        elem === "bigint" ||
        handleOf(elem) !== undefined;
    const promiseElementBoxer = (
        elem: Held,
        spelling: IntrinsicSpelling,
    ): string =>
        isBoxablePromiseElement(elem)
            ? `[](const ${spelling.cppType(elem)}& arg0) -> bbl::ir::Value { return ${spelling.convert({ cpp: "arg0", held: elem, spread: false, constant: undefined }, "value")}; }`
            : "nullptr";
    return [
        ["Promise", dynamicFunction("construct_promise", 1, 1, "value")],
        [
            "Promise.pending",
            () => ({ cpp: "bbl::ir::pending_promise()", held: "value" }),
        ],
        ["Promise.fulfill", dynamicFunction("fulfill_promise", 2, 2, "void")],
        ["Promise.refuse", dynamicFunction("refuse_promise", 2, 2, "void")],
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
            (call, spelling) => {
                const handlers = plainArguments(call, spelling, 0, 2);
                const promiseElem = call.receiver
                    ? promiseOf(call.receiver.held)
                    : undefined;
                if (promiseElem !== undefined) {
                    const elemType = spelling.cppType(promiseElem);
                    const typedSpec: NativeCallbackSpec = {
                        params: [{ type: `const ${elemType}&`, name: "arg0" }],
                        args: [{ cpp: "arg0", held: promiseElem }],
                        result: "value",
                    };
                    const onFulfilled = handlers[0]
                        ? (handlers[0].nativeCallback?.(typedSpec) ??
                          spelling.convert(handlers[0], "value"))
                        : "nullptr";
                    const onRejected = handlers[1]
                        ? (handlers[1].nativeCallback?.(REACTION_SPEC) ??
                          spelling.convert(handlers[1], "value"))
                        : "nullptr";
                    const box = handlers[0]?.nativeCallback
                        ? "nullptr"
                        : promiseElementBoxer(promiseElem, spelling);
                    return {
                        cpp: `bbl::ir::native_typed_promise_then(${call.receiver!.cpp}, ${onFulfilled}, ${onRejected}, ${box})`,
                        held: "value",
                    };
                }
                if (!handlers.some((handler) => handler.nativeCallback))
                    return dynamicThen(call, spelling);
                const [onFulfilled = "nullptr", onRejected = "nullptr"] =
                    handlers.map(
                        (handler) =>
                            handler.nativeCallback?.(REACTION_SPEC) ??
                            spelling.convert(handler, "value"),
                    );
                return {
                    cpp: `bbl::ir::native_promise_then(${receiver(call, spelling, "value")}, ${onFulfilled}, ${onRejected})`,
                    held: "value",
                };
            },
        ],
        [
            "Promise.prototype.catch",
            (call, spelling) => {
                const [rejected] = plainArguments(call, spelling, 0, 1);
                const promiseElem = call.receiver
                    ? promiseOf(call.receiver.held)
                    : undefined;
                if (promiseElem !== undefined) {
                    const onRejected = rejected
                        ? (rejected.nativeCallback?.(REACTION_SPEC) ??
                          spelling.convert(rejected, "value"))
                        : "nullptr";
                    const box = promiseElementBoxer(promiseElem, spelling);
                    return {
                        cpp: `bbl::ir::native_typed_promise_catch(${call.receiver!.cpp}, ${onRejected}, ${box})`,
                        held: "value",
                    };
                }
                return rejected?.nativeCallback
                    ? {
                          cpp: `bbl::ir::native_promise_catch(${receiver(call, spelling, "value")}, ${rejected.nativeCallback(REACTION_SPEC)})`,
                          held: "value",
                      }
                    : dynamicCatch(call, spelling);
            },
        ],
        [
            "Promise.prototype.finally",
            (call, spelling) => {
                const [callback] = plainArguments(call, spelling, 0, 1);
                const promiseElem = call.receiver
                    ? promiseOf(call.receiver.held)
                    : undefined;
                if (promiseElem !== undefined) {
                    const onFinally = callback
                        ? (callback.nativeCallback?.({
                              params: [],
                              args: [],
                              result: "value",
                          }) ?? spelling.convert(callback, "value"))
                        : "bbl::ir::Value()";
                    const box = promiseElementBoxer(promiseElem, spelling);
                    return {
                        cpp: `bbl::ir::native_typed_promise_finally(${call.receiver!.cpp}, ${onFinally}, ${box})`,
                        held: "value",
                    };
                }
                return callback?.nativeCallback
                    ? {
                          cpp: `bbl::ir::native_promise_finally(${receiver(call, spelling, "value")}, ${callback.nativeCallback({ params: [], args: [], result: "value" })})`,
                          held: "value",
                      }
                    : dynamicFinally(call, spelling);
            },
        ],
        // The schedulers and their cancels, by the names schedulers.ts owns.
        ...[...SCHEDULERS].flatMap(([name, kind]): [string, Speller][] =>
            kind === "timeout" || kind === "interval"
                ? [[name, timer(kind === "interval")]]
                : kind === "microtask"
                  ? [
                        [
                            name,
                            (call, spelling) => {
                                const [cb] = plainArguments(
                                    call,
                                    spelling,
                                    1,
                                    1,
                                );
                                if (cb?.nativeCallback)
                                    return {
                                        cpp: `bbl::ir::queue_microtask_callback(${cb.nativeCallback({ params: [], args: [] })})`,
                                        held: "void",
                                    };
                                return {
                                    cpp: `bbl::ir::queue_microtask(${spelling.convert(cb!, "value")})`,
                                    held: "void",
                                };
                            },
                        ],
                    ]
                  : kind === "frame"
                    ? [
                          [
                              name,
                              (call, spelling) => {
                                  const [cb] = plainArguments(
                                      call,
                                      spelling,
                                      1,
                                      1,
                                  );
                                  if (cb?.nativeCallback)
                                      return {
                                          cpp: `bbl::ir::request_animation_frame_callback(${cb.nativeCallback({ params: [{ type: "double", name: "arg0" }], args: [{ cpp: "arg0", held: "number" }] })})`,
                                          held: "number",
                                      };
                                  return {
                                      cpp: `bbl::ir::request_animation_frame(${spelling.convert(cb!, "value")})`,
                                      held: "number",
                                  };
                              },
                          ],
                      ]
                    : kind === "idle"
                      ? [
                            [
                                name,
                                dynamicFunction(
                                    "request_idle_callback",
                                    1,
                                    2,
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
                  : kind === "idle"
                    ? [
                          [
                              name,
                              dynamicFunction(
                                  "cancel_idle_callback",
                                  1,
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
                return {
                    cpp: !value
                        ? `bbl::ir::make_date(${EPOCH_MILLISECONDS_CPP})`
                        : value.held === "number"
                          ? `bbl::ir::make_date(${value.cpp})`
                          : value.held === "string"
                            ? `bbl::ir::date_from_text(${value.cpp})`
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
    const weakKeyMethod =
        (
            nativeHelper: string,
            dynamicHelper: string,
            arity: number,
            result: Held,
        ): Speller =>
        (call, spelling) => {
            const args = plainArguments(call, spelling, arity, arity);
            const key = args[0]!;
            if (isWeakNativeKey(key.held)) {
                const rest = args
                    .slice(1)
                    .map((arg) => `, ${spelling.convert(arg, "value")}`)
                    .join("");
                return {
                    cpp: `bbl::ir::${nativeHelper}(${receiver(call, spelling, "value")}, bbl::ir::weak_key_identity(${key.cpp})${rest})`,
                    held: result,
                };
            }
            return dynamicFunction(
                dynamicHelper,
                arity,
                arity,
                result,
                "value",
            )(call, spelling);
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
            weakKeyMethod("weak_map_get", "map_get", 1, "value"),
        ],
        [
            "WeakMap.prototype.set",
            weakKeyMethod("weak_map_set", "map_set", 2, "value"),
        ],
        [
            "Set.prototype.add",
            dynamicFunction("set_add", 1, 1, "value", "value"),
        ],
        [
            "WeakSet.prototype.add",
            weakKeyMethod("weak_set_add", "set_add", 1, "value"),
        ],
    ];
    for (const owner of ["Map", "Set", "WeakMap", "WeakSet"]) {
        const isWeak = owner.startsWith("Weak");
        rows.push(
            [
                `${owner}.prototype.has`,
                isWeak
                    ? weakKeyMethod(
                          "weak_collection_has",
                          "collection_has",
                          1,
                          "boolean",
                      )
                    : dynamicFunction(
                          "collection_has",
                          1,
                          1,
                          "boolean",
                          "value",
                      ),
            ],
            [
                `${owner}.prototype.delete`,
                isWeak
                    ? weakKeyMethod(
                          "weak_collection_delete",
                          "collection_delete",
                          1,
                          "boolean",
                      )
                    : dynamicFunction(
                          "collection_delete",
                          1,
                          1,
                          "boolean",
                          "value",
                      ),
            ],
        );
        if (isWeak) continue;
        rows.push(
            [
                `${owner}.prototype.clear`,
                dynamicFunction("collection_clear", 0, 0, "void", "value"),
            ],
            [
                `${owner}.prototype.forEach`,
                dynamicFunction("collection_for_each", 1, 2, "void", "value"),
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
    return typedArrayElementTypes.flatMap(
        ([name, element]): [string, Speller][] => [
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
                    if (
                        !map &&
                        source &&
                        (elementsOf(source.held) === "number" ||
                            elementsOf(source.held) === "value" ||
                            typedOf(source.held) !== undefined)
                    )
                        return {
                            cpp: `bbl::ir::typed_value_from<${element}>(${source.cpp})`,
                            held: "value",
                        };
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
            [`${name}.prototype.set`, typedSet],
            [
                `${name}.prototype.reverse`,
                arrayMethod("typed_reverse", [], 0, "value"),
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
            ...(["reduce", "reduceRight"] as const).map(
                (method): [string, Speller] => [
                    `${name}.prototype.${method}`,
                    (call, spelling) => {
                        const [callback, initial] = plainArguments(
                            call,
                            spelling,
                            1,
                            2,
                        );
                        return {
                            cpp: `bbl::ir::typed_reduce(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}, ${method === "reduceRight"}, ${initial ? `std::optional<bbl::ir::Value>(${spelling.convert(initial, "value")})` : "std::nullopt"})`,
                            held: "value",
                        };
                    },
                ],
            ),
            ...(["some", "every"] as const).map((method): [string, Speller] => [
                `${name}.prototype.${method}`,
                (call, spelling) => {
                    const [callback, thisArg] = plainArguments(
                        call,
                        spelling,
                        1,
                        2,
                    );
                    return {
                        cpp: `bbl::ir::typed_some(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}, ${method === "every"}${thisArg ? `, ${spelling.convert(thisArg, "value")}` : ""})`,
                        held: "boolean",
                    };
                },
            ]),
            [
                `${name}.prototype.forEach`,
                (call, spelling) => {
                    const [callback, thisArg] = plainArguments(
                        call,
                        spelling,
                        1,
                        2,
                    );
                    return {
                        cpp: `bbl::ir::typed_for_each(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}${thisArg ? `, ${spelling.convert(thisArg, "value")}` : ""})`,
                        held: "void",
                    };
                },
            ],
            [
                `${name}.prototype.find`,
                (call, spelling) => {
                    const [callback, thisArg] = plainArguments(
                        call,
                        spelling,
                        1,
                        2,
                    );
                    return {
                        cpp: `bbl::ir::typed_find(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}${thisArg ? `, ${spelling.convert(thisArg, "value")}` : ""})`,
                        held: "value",
                    };
                },
            ],
            [
                `${name}.prototype.findIndex`,
                (call, spelling) => {
                    const [callback, thisArg] = plainArguments(
                        call,
                        spelling,
                        1,
                        2,
                    );
                    return {
                        cpp: `bbl::ir::typed_find_index(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}${thisArg ? `, ${spelling.convert(thisArg, "value")}` : ""})`,
                        held: "number",
                    };
                },
            ],
            [
                `${name}.prototype.filter`,
                (call, spelling) => {
                    const [callback, thisArg] = plainArguments(
                        call,
                        spelling,
                        1,
                        2,
                    );
                    return {
                        cpp: `bbl::ir::typed_filter(${receiver(call, spelling, "value")}, ${spelling.convert(callback!, "value")}${thisArg ? `, ${spelling.convert(thisArg, "value")}` : ""})`,
                        held: "value",
                    };
                },
            ],
            [
                `${name}.prototype.sort`,
                (call, spelling) => {
                    const [compareFn] = plainArguments(call, spelling, 0, 1);
                    return {
                        cpp: `bbl::ir::typed_sort(${receiver(call, spelling, "value")}, ${compareFn ? spelling.convert(compareFn, "value") : "bbl::ir::Value()"})`,
                        held: "value",
                    };
                },
            ],
        ],
    );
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
        header: WEB_HEADER,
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
        ...lanes.map(([method, lane]) =>
            row(`DataView.prototype.set${method}`, (call, spelling) => {
                const [offset, value, little] = plainArguments(
                    call,
                    spelling,
                    2,
                    3,
                );
                const native = call.receiver?.held === "dataview";
                const view = native
                    ? call.receiver.cpp
                    : receiver(call, spelling, "value");
                const unboxed =
                    offset!.held === "number" &&
                    value!.held === "number" &&
                    (!little || little.held === "boolean");
                return {
                    cpp:
                        unboxed || native
                            ? `bbl::ir::data_view_set<bbl::ir::DataViewLane::${lane}>(${view}, ${spelling.convert(offset!, "number")}, ${spelling.convert(value!, "number")}, ${little ? (little.held === "boolean" ? little.cpp : `bbl::ir::truthy(${spelling.convert(little, "value")})`) : "false"})`
                            : `bbl::ir::data_view_set<bbl::ir::DataViewLane::${lane}>(${view}, ${optionalValue(spelling, offset)}, ${optionalValue(spelling, value)}, ${optionalValue(spelling, little)})`,
                    held: "void",
                };
            }),
        ),
        row("TextDecoder", constructed("TextDecoder", "make_text_decoder", 2)),
        row("TextEncoder", constructed("TextEncoder", "make_text_encoder", 0)),
        row("TextEncoder.prototype.encode", (call, spelling) => {
            const [input] = plainArguments(call, spelling, 0, 1);
            const textCpp = input
                ? input.held === "string"
                    ? input.cpp
                    : `[](const bbl::ir::Value& s) -> std::string { return s.is<bbl::ir::Undefined>() ? std::string{} : bbl::ir::to_string(s); }(${spelling.convert(input, "value")})`
                : "std::string{}";
            return {
                cpp: `bbl::ir::u8_value(bbl::ir::text_encoder_encode(${receiver(call, spelling, "value")}, ${textCpp}))`,
                held: "value",
            };
        }),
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
                    : `[](const bbl::UiClientRect& box) { return bbl::ir::make_dom_rect(box.left, box.top, box.bounding_width, box.bounding_height); }(bbl::ui_get_client_rect(${domEngine(spelling)}, ${element(call.receiver, spelling, "A measured element")}))`,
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
    return [
        webFileRow("URL.createObjectURL", (call, spelling) => {
            inRealm("URL.createObjectURL", spelling);
            const [blob] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::create_object_url(${spelling.convert(blob!, "value")})`,
                held: "string",
            };
        }),
        webFileRow("URL.revokeObjectURL", (call, spelling) => {
            inRealm("URL.revokeObjectURL", spelling);
            const [url] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::revoke_object_url(${spelling.convert(url!, "value")})`,
                held: "void",
            };
        }),
    ];
}

/** Canvas and stream objects need no audio graph. The graph factories share their handles. */
function mediaStreamRows(): NativeIntrinsicRow[] {
    const row = (
        name: string,
        spell: Speller,
        bodyHeader?: string,
    ): NativeIntrinsicRow => ({
        name,
        spell,
        features: ["platform:media-stream"],
        ...(bodyHeader ? { bodyHeader } : {}),
    });
    const stream = heldHandle("media-stream");
    const track = heldHandle("media-stream-track");
    return [
        row(
            "MediaStream",
            (call, spelling) => {
                const [source] = plainArguments(call, spelling, 0, 1);
                return {
                    cpp: source
                        ? `bbl::ir::construct_media_stream(${spelling.convert(source, "value")})`
                        : "bbl::pal::create_media_stream()",
                    held: stream,
                };
            },
            "ir_media_stream.hpp",
        ),
        row(
            "HTMLCanvasElement.prototype.captureStream",
            (call, spelling) => {
                const [rate] = plainArguments(call, spelling, 0, 1);
                return {
                    cpp: `(static_cast<void>(${receiver(call, spelling, "value")}), bbl::ir::capture_stream(${optionalValue(spelling, rate)}))`,
                    held: stream,
                };
            },
            "ir_media_stream.hpp",
        ),
        ...MEDIA_STREAM_TRACK_LISTS.map(([name]) =>
            row(`MediaStream.prototype.${name}`, (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                const list = webAudioMemberCall("MediaStream", name)(
                    receiver(call, spelling, stream),
                    [],
                );
                return { cpp: `bbl::ir::engine_array(${list})`, held: "value" };
            }),
        ),
        ...(["addTrack", "removeTrack"] as const).map((name) =>
            row(`MediaStream.prototype.${name}`, (call, spelling) => {
                const [item] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: webAudioMemberCall("MediaStream", name)(
                        receiver(call, spelling, stream),
                        [spelling.convert(item!, track)],
                    ),
                    held: "void",
                };
            }),
        ),
        row("MediaStream.prototype.getTrackById", (call, spelling) => {
            const [id] = plainArguments(call, spelling, 1, 1);
            const found = webAudioMemberCall("MediaStream", "getTrackById")(
                receiver(call, spelling, stream),
                [spelling.string(id!)],
            );
            return { cpp: `bbl::ir::nullable_engine(${found})`, held: "value" };
        }),
        ...(
            [
                ["MediaStream", "clone", stream],
                ["MediaStreamTrack", "clone", track],
                ["MediaStreamTrack", "stop", track],
            ] as const
        ).map(([record, name, owner]) =>
            row(`${record}.prototype.${name}`, (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: webAudioMemberCall(record, name)(
                        receiver(call, spelling, owner),
                        [],
                    ),
                    held: name === "stop" ? "void" : owner,
                };
            }),
        ),
        row(
            "MediaRecorder.isTypeSupported",
            (call, spelling) => {
                const [type] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::pal::media_recorder_type_supported(${spelling.string(type!)})`,
                    held: "boolean",
                };
            },
            "pal_media_stream.hpp",
        ),
        row(
            "MediaRecorder",
            (call, spelling) => {
                const [source, options] = plainArguments(call, spelling, 1, 2);
                return {
                    cpp: `bbl::ir::construct_media_recorder(${spelling.convert(source!, stream)}, ${optionalValue(spelling, options)})`,
                    held: "value",
                };
            },
            "ir_media_stream.hpp",
        ),
        ...(["start", "stop", "pause", "resume", "requestData"] as const).map(
            (name) =>
                row(`MediaRecorder.prototype.${name}`, (call, spelling) => {
                    const [time] = plainArguments(
                        call,
                        spelling,
                        0,
                        name === "start" ? 1 : 0,
                    );
                    return {
                        cpp: `(static_cast<void>(${receiver(call, spelling, "value")}), static_cast<void>(${optionalValue(spelling, time)}), bbl::pal::uninhabited_member<void>("MediaRecorder.${name}"))`,
                        held: "void",
                    };
                }),
        ),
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
        row("AudioContext", (call, spelling) => {
            const [opts] = plainArguments(call, spelling, 0, 1);
            const discard = opts
                ? `static_cast<void>(${spelling.convert(opts, "value")}), `
                : "";
            return {
                cpp: `(${discard}bbl::pal::audio_create_context())`,
                held: heldHandle("audio-context"),
            };
        }),
        ...(
            [
                ["resume", "Resume", "audio_resume"],
                ["suspend", "Suspend", "audio_suspend"],
                ["close", "Close", "audio_close_context"],
            ] as const
        ).map(([method, action, operation]) =>
            row(`AudioContext.prototype.${method}`, (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                const handle = context(call, spelling);
                return {
                    // A page's loop settles it once the device changed.
                    cpp: spelling.realm()
                        ? `bbl::ir::promise_void(bbl::pal::audio_context_transition(${handle}, bbl::pal::AudioContextAction::${action}))`
                        : `(bbl::pal::${operation}(${handle}), bbl::ir::promise_resolve())`,
                    held: "value",
                };
            }),
        ),
        row(
            "AudioContext.prototype.createMediaStreamDestination",
            (call, spelling) => {
                plainArguments(call, spelling, 0, 0);
                return {
                    cpp: `bbl::pal::audio_create_media_stream_destination(${context(call, spelling)})`,
                    held: heldHandle("audio-node"),
                };
            },
            ["audio:media-stream", "platform:media-stream"],
        ),
        row(
            "AudioContext.prototype.createMediaStreamSource",
            (call, spelling) => {
                const [st] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: `bbl::pal::audio_create_media_stream_source(${context(call, spelling)}, ${spelling.convert(st!, heldHandle("media-stream"))})`,
                    held: heldHandle("audio-node"),
                };
            },
            ["audio:media-stream", "platform:media-stream"],
        ),
        row(
            "AudioContext.prototype.createMediaElementSource",
            (call, spelling) => {
                const [el] = plainArguments(call, spelling, 1, 1);
                return {
                    cpp: webAudioMemberCall(
                        "AudioContext",
                        "createMediaElementSource",
                    )(context(call, spelling), [
                        spelling.convert(el!, heldHandle("audio-element")),
                    ]),
                    held: heldHandle("audio-node"),
                };
            },
            ["audio:media-element"],
        ),
        // Unrouted, the element plays to its engine's audio session.
        row(
            "Audio",
            (call, spelling) => {
                const [url] = plainArguments(call, spelling, 0, 1);
                return {
                    cpp: `bbl::pal::audio_create_element(${[`${domEngine(spelling)}.audio_session`, ...(url ? [spelling.string(url)] : [])].join(", ")})`,
                    held: heldHandle("audio-element"),
                };
            },
            ["audio:media-element"],
        ),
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
            const destInner =
                optionalOf(destination!.held)?.value ?? destination!.held;
            const param = handleOf(destInner) === "audio-param";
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
    const compressionRow = bodyHeaderRow("ir_web_compression.hpp", [
        "platform:web-objects",
        "platform:compression",
    ]);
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
        webFileRow("Blob.prototype.text", method("Blob.text", "blob_text", 0)),
        webFileRow(
            "Blob.prototype.arrayBuffer",
            method("Blob.arrayBuffer", "blob_array_buffer", 0),
        ),
        webFileRow(
            "FileReader",
            construct("FileReader", () => "bbl::ir::make_file_reader()", 0, 0),
        ),
        webFileRow(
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
            ["data:json"],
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
        READ_PACKAGED_ARRAY_BUFFER,
        (_call, spelling) => {
            const path =
                spelling.packagedFetch() ??
                spelling.refuse(
                    "A synchronous packaged ArrayBuffer read must resolve to a packaged asset.",
                );
            return {
                cpp: `bbl::ir::read_packaged_array_buffer(${path("")})`,
                held: "value",
            };
        },
    ],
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
        (call, spelling) => {
            if (call.arguments.some((a) => a.spread)) {
                const parts = call.arguments.map((a) =>
                    a.spread
                        ? `for (const auto& _v : bbl::ir::collect(${spelling.convert(a, "value")})) _codes.push_back(bbl::ir::to_number(_v));`
                        : `_codes.push_back(${spelling.number(a)});`,
                );
                return {
                    cpp: `[&]() { std::vector<double> _codes; ${parts.join(" ")} return bbl::js::${helper}(_codes); }()`,
                    held: "string",
                };
            }
            return {
                cpp: `bbl::js::${helper}({${plainArguments(
                    call,
                    spelling,
                    0,
                    Number.POSITIVE_INFINITY,
                )
                    .map((value) => spelling.number(value))
                    .join(", ")}})`,
                held: "string",
            };
        },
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
    [
        "Object.defineProperty",
        dynamicFunction("object_define_property", 3, 3, "value"),
    ],
    [
        "Object.defineProperties",
        dynamicFunction("object_define_properties", 2, 2, "value"),
    ],
    [
        "Clipboard.prototype.writeText",
        (call, spelling) => {
            const [text] = plainArguments(call, spelling, 1, 1);
            if (spelling.realm() && !spelling.workerModule()) {
                return {
                    cpp: `(static_cast<void>(${receiver(call, spelling, "value")}), bbl::ir::promise_void(bbl::pal::window_clipboard_write(${spelling.string(text!)})))`,
                    held: "value",
                };
            }
            return {
                cpp: `(static_cast<void>(${receiver(call, spelling, "value")}), static_cast<void>(${spelling.string(text!)}), bbl::ir::promise_resolve(bbl::ir::Value()))`,
                held: "value",
            };
        },
    ],
    [
        "Clipboard.prototype.readText",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `(static_cast<void>(${receiver(call, spelling, "value")}), bbl::ir::promise_resolve(bbl::ir::Value(std::string{})))`,
                held: "value",
            };
        },
    ],
    [
        "WeakRef",
        (call, spelling) => {
            const [target] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::make_weak_ref(${spelling.convert(target!, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "WeakRef.prototype.deref",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::weak_ref_deref(${receiver(call, spelling, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "Event.prototype.composedPath",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::call_event_value_method(${receiver(call, spelling, "value")}, "composedPath", bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{}))`,
                held: "value",
            };
        },
    ],
    [
        "PointerEvent.prototype.getCoalescedEvents",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::call_event_value_method(${receiver(call, spelling, "value")}, "getCoalescedEvents")`,
                held: "value",
            };
        },
    ],
    [
        "DOMStringList.prototype.contains",
        (call, spelling) => {
            const [item] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::array_includes(${receiver(call, spelling, "value")}, ${spelling.convert(item!, "value")})`,
                held: "boolean",
            };
        },
    ],
    [
        "Headers.prototype.get",
        (call, spelling) => {
            const [name] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::headers_get(${receiver(call, spelling, "value")}, ${spelling.string(name!)})`,
                held: "value",
            };
        },
    ],
    [
        "HTMLMediaElement.prototype.play",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            const audio = audioElementReceiver(call, spelling);
            if (audio)
                return {
                    cpp: `bbl::ir::promise_void(${webAudioMemberCall("HTMLAudioElement", "play")(audio, [])})`,
                    held: "value",
                };
            const video = videoElementReceiver(call, spelling);
            if (video)
                return {
                    cpp: `bbl::ir::promise_void(bbl::ui_video_play(${video}))`,
                    held: "value",
                };
            return {
                cpp: `(static_cast<void>(${receiver(call, spelling, "value")}), bbl::ir::promise_resolve(bbl::ir::Value()))`,
                held: "value",
            };
        },
    ],
    ...(["pause", "load"] as const).map((method): [string, Speller] => [
        `HTMLMediaElement.prototype.${method}`,
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            const audio = audioElementReceiver(call, spelling);
            if (audio)
                return {
                    cpp: webAudioMemberCall("HTMLAudioElement", method)(
                        audio,
                        [],
                    ),
                    held: "void",
                };
            const video = videoElementReceiver(call, spelling);
            if (video)
                return {
                    cpp: `bbl::ui_video_${method}(${video})`,
                    held: "void",
                };
            return {
                cpp: `static_cast<void>(${receiver(call, spelling, "value")})`,
                held: "void",
            };
        },
    ]),
    [
        "Image",
        (call, spelling) => {
            const args = plainArguments(call, spelling, 0, 2);
            const engine = spelling.engine();
            if (engine) {
                return {
                    cpp: uiCreateElementCpp(engine, cppStringLiteral("img")),
                    held: heldHandle("ui-element"),
                };
            }
            const discarded = args
                .map(
                    (a) => `static_cast<void>(${spelling.convert(a, "value")})`,
                )
                .join(", ");
            return {
                cpp: `${discarded ? `(${discarded}, ` : ""}bbl::ir::make_literal()${discarded ? ")" : ""}`,
                held: "value",
            };
        },
    ],
    [
        "HTMLTableRowElement.prototype.insertCell",
        (call, spelling) => {
            const [index] = plainArguments(call, spelling, 0, 1);
            const engineCpp = domEngine(spelling);
            const rowCpp = element(call.receiver, spelling, "insertCell's row");
            const idxDiscard = index
                ? `static_cast<void>(${spelling.number(index)}); `
                : "";
            return {
                cpp: `[&](const bbl::UiElementHandle row) { ${idxDiscard}const auto cell = ${uiCreateElementCpp(engineCpp, cppStringLiteral("td"))}; ${uiAppendChildCpp(engineCpp, "row", "cell")}; return cell; }(${rowCpp})`,
                held: heldHandle("ui-element"),
            };
        },
    ],
    ...(
        [
            ["getItem", 1, 1, "value"],
            ["setItem", 2, 2, "void"],
            ["removeItem", 1, 1, "void"],
            ["clear", 0, 0, "void"],
            ["key", 1, 1, "value"],
        ] as const
    ).map(([method, min, max, held]): [string, Speller] => [
        `Storage.prototype.${method}`,
        (call, spelling) => {
            const args = plainArguments(call, spelling, min, max).map((arg) =>
                spelling.convert(arg, "value"),
            );
            const called = `[&](const bbl::ir::Value& target) { bbl::ir::MethodCache c; return bbl::ir::call_method(target, "${method}", c, bbl::js::Array<bbl::ir::Value>{${args.join(", ")}}); }(${receiver(call, spelling, "value")})`;
            return held === "void"
                ? { cpp: `static_cast<void>(${called})`, held: "void" }
                : { cpp: called, held: "value" };
        },
    ]),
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
                cpp: !value
                    ? "std::string()"
                    : value.held === "value"
                      ? `bbl::ir::string_call(${value.cpp})`
                      : spelling.string(value),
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
        "Atomics.load",
        (call, spelling) => {
            const [typed, index] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::atomics_load(${spelling.convert(typed!, "value")}, ${spelling.number(index!)})`,
                held: "number",
            };
        },
    ],
    [
        "Atomics.store",
        (call, spelling) => {
            const [typed, index, value] = plainArguments(call, spelling, 3, 3);
            return {
                cpp: `bbl::ir::atomics_store(${spelling.convert(typed!, "value")}, ${spelling.number(index!)}, ${spelling.number(value!)})`,
                held: "number",
            };
        },
    ],
    ...(
        [
            ["add", "add"],
            ["sub", "sub"],
            ["and", "bit_and"],
            ["or", "bit_or"],
            ["xor", "bit_xor"],
            ["exchange", "exchange"],
        ] as const
    ).map(([name, op]): [string, Speller] => [
        `Atomics.${name}`,
        (call, spelling) => {
            const [typed, index, value] = plainArguments(call, spelling, 3, 3);
            return {
                cpp: `bbl::ir::atomics_modify<bbl::js::AtomicOperation::${op}>(${spelling.convert(typed!, "value")}, ${spelling.number(index!)}, ${spelling.number(value!)})`,
                held: "number",
            };
        },
    ]),
    [
        "Atomics.compareExchange",
        (call, spelling) => {
            const [typed, index, expected, replacement] = plainArguments(
                call,
                spelling,
                4,
                4,
            );
            return {
                cpp: `bbl::ir::atomics_compare_exchange(${spelling.convert(typed!, "value")}, ${spelling.number(index!)}, ${spelling.number(expected!)}, ${spelling.number(replacement!)})`,
                held: "number",
            };
        },
    ],
    [
        "Atomics.notify",
        (call, spelling) => {
            const [typed, index, count] = plainArguments(call, spelling, 2, 3);
            const countCpp = count
                ? spelling.number(count)
                : "std::numeric_limits<double>::infinity()";
            return {
                cpp: `bbl::ir::atomics_notify(${spelling.convert(typed!, "value")}, ${spelling.number(index!)}, ${countCpp})`,
                held: "number",
            };
        },
    ],
    [
        "Atomics.isLockFree",
        (call, spelling) => {
            const [size] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::js::atomics_is_lock_free(${spelling.number(size!)})`,
                held: "boolean",
            };
        },
    ],
    [
        "location.reload",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp:
                    spelling.realm() && !spelling.workerModule()
                        ? "bbl::pal::window_location_reload()"
                        : "static_cast<void>(0)",
                held: "void",
            };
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
    // A navigation of this window, as `location.href`'s store navigates;
    // the window keeps no session history `replace` would not extend.
    ...["location.assign", "location.replace"].map(
        (name): [string, Speller] => [
            name,
            (call, spelling) => {
                const [url] = plainArguments(call, spelling, 1, 1);
                const href =
                    spelling.documentUrl() ??
                    spelling.refuse(
                        `${name} outside a window application is not spelled.`,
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
            // A value held dynamic or optional may be the undefined it answers for.
            const absent =
                value!.stringifiesNothing ||
                value!.held === "value" ||
                optionalOf(value!.held) !== undefined;
            return {
                cpp: `bbl::ir::${absent ? "json_stringify_optional" : "json_stringify"}(${[
                    spelling.convert(value!, "value"),
                    ...(space ? [spelling.number(space)] : []),
                ].join(", ")})`,
                held: absent ? heldOptional("undefined", "string") : "string",
            };
        },
    ],
    [
        "Number",
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 0, 1);
            if (!value) return { cpp: "0.0", held: "number" };
            if (value.held === "number")
                return { cpp: value.cpp, held: "number" };
            if (value.held === "boolean")
                return { cpp: `((${value.cpp}) ? 1.0 : 0.0)`, held: "number" };
            return {
                cpp: `bbl::ir::to_number(${spelling.convert(value, "value")})`,
                held: "number",
            };
        },
    ],
    [
        "Boolean",
        (call, spelling) => {
            const [value] = plainArguments(call, spelling, 0, 1);
            if (!value) return { cpp: "false", held: "boolean" };
            if (value.held === "boolean")
                return { cpp: value.cpp, held: "boolean" };
            if (
                value.held === "number" ||
                value.held === "string" ||
                value.held === "bigint"
            )
                return {
                    cpp: `bbl::ir::truthy(${value.cpp})`,
                    held: "boolean",
                };
            return {
                cpp: `bbl::ir::truthy(${spelling.convert(value, "value")})`,
                held: "boolean",
            };
        },
    ],
    ["Number.isFinite", numberPredicateFunction("number_is_finite")],
    ["Number.isNaN", numberPredicateFunction("number_is_nan")],
    ["Number.isInteger", numberPredicateFunction("number_is_integer")],
    ["Number.isSafeInteger", numberPredicateFunction("number_is_safe_integer")],
    ["isFinite", numberPredicateFunction("is_finite")],
    ["isNaN", numberPredicateFunction("is_nan")],
    [
        "Array.isArray",
        (call, spelling) => {
            const [arg] = plainArguments(call, spelling, 1, 1);
            if (variantOf(arg!.held))
                return {
                    cpp: `bbl::ir::variant_is_array(${arg!.cpp})`,
                    held: "boolean",
                };
            if (elementsOf(arg!.held))
                return {
                    cpp: `(static_cast<void>(${arg!.cpp}), true)`,
                    held: "boolean",
                };
            if (
                structOf(arg!.held) !== undefined ||
                entriesOf(arg!.held) !== undefined ||
                membersOf(arg!.held) !== undefined ||
                dictionaryOf(arg!.held) !== undefined ||
                typedOf(arg!.held) !== undefined ||
                promiseOf(arg!.held) !== undefined ||
                closureOf(arg!.held) !== undefined ||
                arg!.held === "dataview"
            )
                return {
                    cpp: `(static_cast<void>(${arg!.cpp}), false)`,
                    held: "boolean",
                };
            if (arg!.held === "json")
                return {
                    cpp: `(${arg!.cpp}).is_array()`,
                    held: "boolean",
                };
            return {
                cpp: `bbl::ir::is_array(${spelling.convert(arg!, "value")})`,
                held: "boolean",
            };
        },
    ],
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
    [
        "Reflect.get",
        (call, spelling) => {
            const [target, key] = plainArguments(call, spelling, 2, 3);
            return {
                cpp: `bbl::ir::element(${spelling.convert(target!, "value")}, ${spelling.convert(key!, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "Proxy",
        (call, spelling) => {
            const [target, handler] = plainArguments(call, spelling, 2, 2);
            return {
                cpp: `bbl::ir::make_proxy(${spelling.convert(target!, "value")}, ${spelling.convert(handler!, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "encodeURIComponent",
        (call, spelling) => {
            const [str] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::js::encode_uri_component(${spelling.string(str!)})`,
                held: "string",
            };
        },
    ],
    [
        "btoa",
        (call, spelling) => {
            const [str] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::base64_encode(${spelling.string(str!)})`,
                held: "string",
            };
        },
    ],
    [
        "atob",
        (call, spelling) => {
            const [str] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::base64_decode(${spelling.string(str!)})`,
                held: "string",
            };
        },
    ],
    [
        "String.prototype.codePointAt",
        (call, spelling) => {
            const [pos] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::optional_engine(bbl::js::string_code_point_at(${receiver(call, spelling, "string")}, ${spelling.number(pos!)}))`,
                held: {
                    kind: "optional",
                    absent: "undefined",
                    value: "number",
                },
            };
        },
    ],
    [
        "Intl.DateTimeFormat",
        (call, spelling) => {
            // The host's own zone and language are all it resolves.
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: "bbl::ir::box_engine(bbl::js::make_date_time_format())",
                held: "value",
            };
        },
    ],
    [
        "Symbol",
        (call, spelling) => {
            const [description] = plainArguments(call, spelling, 0, 1);
            return {
                cpp: `bbl::ir::make_symbol(${description ? spelling.convert(description, "value") : "bbl::ir::Value()"})`,
                held: "value",
            };
        },
    ],
    [
        "Symbol.for",
        (call, spelling) => {
            const [key] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::Value(bbl::js::Symbol::registered(${spelling.string(key!)}))`,
                held: "value",
            };
        },
    ],
    [
        "Symbol.keyFor",
        (call, spelling) => {
            const [symbol] = plainArguments(call, spelling, 1, 1);
            return {
                cpp: `bbl::ir::symbol_key_for(${spelling.convert(symbol!, "value")})`,
                held: "value",
            };
        },
    ],
    [
        "Symbol.prototype.toString",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            return {
                cpp: `bbl::ir::symbol_of(${receiver(call, spelling, "value")}).to_string()`,
                held: "string",
            };
        },
    ],
    [
        "document.exitFullscreen",
        (_call, spelling) => ({
            cpp:
                spelling.realm() && !spelling.workerModule()
                    ? "bbl::ir::promise_void(bbl::pal::window_exit_fullscreen())"
                    : "bbl::ir::promise_resolve()",
            held: "value",
        }),
    ],
    ["document.hasFocus", () => ({ cpp: "true", held: "boolean" })],
    [
        "IdleDeadline.prototype.timeRemaining",
        (call, spelling) => {
            plainArguments(call, spelling, 0, 0);
            const deadline = receiver(call, spelling, "value");
            return {
                cpp: `bbl::ir::to_number(bbl::ir::call(bbl::ir::get(${deadline}, "timeRemaining"), bbl::ir::Value(), bbl::ir::Args{}))`,
                held: "number",
            };
        },
    ],
    [
        "CanvasImageData.prototype.createImageData",
        (call, spelling) => {
            if (offscreen2DReceiver(spelling))
                spelling.refuse(
                    "Offscreen 2D createImageData is not supported.",
                );
            const [w, h] = plainArguments(call, spelling, 1, 2);
            const wCpp = spelling.number(w!);
            const hCpp = h ? spelling.number(h) : wCpp;
            return {
                cpp: `[&](double w, double h) -> bbl::ir::Value { static_cast<void>(${receiver(call, spelling, "value")}); const auto len = static_cast<double>(std::max<std::int64_t>(0, static_cast<std::int64_t>(w) * static_cast<std::int64_t>(h) * 4)); static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"width", "height", "data"}); return bbl::ir::make_object(s, {bbl::ir::Value(w), bbl::ir::Value(h), bbl::ir::typed_value(bbl::js::TypedArray<std::uint8_t>(static_cast<std::size_t>(len)))}); }(${wCpp}, ${hCpp})`,
                held: "value",
            };
        },
    ],
    ...(
        [
            ["HTMLTableElement.prototype.createTBody", "tbody"],
            ["HTMLTableElement.prototype.createTHead", "thead"],
            ["HTMLTableSectionElement.prototype.insertRow", "tr"],
        ] as const
    ).map(([method, tag]): [string, Speller] => [
        method,
        (call, spelling) => {
            const [index] = plainArguments(call, spelling, 0, 1);
            const eng = domEngine(spelling);
            const parentCpp = element(
                call.receiver,
                spelling,
                `${method}'s receiver`,
            );
            const discard = index
                ? `static_cast<void>(${spelling.number(index)}); `
                : "";
            return {
                cpp: `[&]() { ${discard}const auto created = ${uiCreateElementCpp(eng, cppStringLiteral(tag))}; static_cast<void>(${uiAppendChildCpp(eng, parentCpp, "created")}); return created; }()`,
                held: heldHandle("ui-element"),
            };
        },
    ]),
    [
        "Worker.prototype.terminate",
        (call, spelling) => ({
            cpp: `static_cast<void>(${receiver(call, spelling, "value")})`,
            held: "void",
        }),
    ],
    [
        "DateTimeFormat.prototype.resolvedOptions",
        (call, spelling) => ({
            cpp: `bbl::ir::make_object(bbl::ir::Shape::literal({"timeZone"}), {bbl::ir::Value(*bbl::ir::unbox_engine<bbl::js::DateTimeFormat>(${receiver(call, spelling, "value")}, "an Intl.DateTimeFormat"))})`,
            held: "value",
        }),
    ],
    [
        "Element.prototype.requestFullscreen",
        (call, spelling) => {
            const [opts] = plainArguments(call, spelling, 0, 1);
            const discard = opts
                ? `static_cast<void>(${spelling.convert(opts, "value")}), `
                : "";
            if (spelling.realm() && !spelling.workerModule()) {
                return {
                    cpp: `[&](const bbl::UiElementHandle el) { ${discard}return bbl::ir::promise_void(bbl::pal::window_request_fullscreen(el)); }(${element(call.receiver, spelling, "requestFullscreen's element")})`,
                    held: "value",
                };
            }
            return {
                cpp: `(static_cast<void>(${element(call.receiver, spelling, "requestFullscreen's element")}), ${discard}bbl::ir::promise_resolve())`,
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
        ["Object.is", 2],
        ["Object.freeze", 1],
        ["matchMedia", 1],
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
            ["DOMException", "bbl::ir::error_class"] as const,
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
            ["DataView", "bbl::ir::data_view_class"],
            ["Blob", "bbl::ir::blob_class"],
            ...typedArrayClasses,
        ].map(([name, table]): [string, (value: string) => string] => [
            name,
            (value) => `bbl::ir::instance_of(${value}, ${table})`,
        ]),
    ]);
