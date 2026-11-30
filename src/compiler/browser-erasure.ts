import {
    deferredCapabilityDescriptor,
    deferredPropertyDescriptor,
} from "./deferred-capabilities.js";
import { hasDomLowering } from "./dom-lowerings.js";
import { hostAccessorValue } from "./host-globals.js";
import { windowViewportDimension } from "./canvas.js";
import { gpuValue } from "./gpu-value.js";
import {
    emissionArray,
    EmissionSet,
    EmissionMap,
} from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import type { CompilerSymbols } from "./symbols.js";
import type { ResolvedCompileOptions } from "./types.js";
import {
    deploymentUrl,
    moduleRelativeUrl,
    nativeModuleUrl,
} from "./deployment.js";
// Browser environment recognition and bounded erasure. Platform-backed
// values stay on the native lowering path; deployment queries fold against
// the configured search string. Unrepresented browser instrumentation is
// handled separately from observable platform operations.
import ts from "typescript";
import {
    undefinedValue,
    absenceOfNull,
    isAbsentValue,
} from "./values/model.js";
import { cancelledSchedulerOf, schedulerOf } from "./schedulers.js";
import { forEachAnalysisNode } from "./analysis-walk.js";
import {
    argumentAt,
    identifierText,
    isAssignmentExpression,
    outermostWrapper,
    isOperandSelection,
    stringLiteralText,
    valueOperands,
    plainDataMembers,
    equalityOperator,
    functionKind,
    variableKind,
    isMemberAccess,
    ANY_KEY,
    optionalChainReceivers,
    unwrapExpression,
    isConstDeclaration,
} from "./syntax.js";
import { promiseExecutor } from "./promise-executor.js";
import { isNativeBrowserFileExpression } from "./browser-file.js";
import { customEventDispatchTarget } from "./custom-events.js";
import {
    isDomInstanceOf,
    picksElementMembers,
    windowInterfaceTypeof,
} from "./dom-targets.js";
import {
    hasOnlyReportingEffects,
    writesUnobservedCanvasMetadata,
} from "./canvas-instrumentation.js";
import { isStaticMember, staticClassMember } from "./class-members.js";
import { isTouchListType, platformHandleKind } from "./data-types.js";
import { isInputSnapshotHandleKind } from "./data-types/handles.js";
import {
    declaredIn,
    declaredInDomLibrary,
    declaredGlobalTypeof,
    libraryName,
    namedMember,
    libraryStaticMember,
    isLibraryStatic,
    accessedPropertySymbol,
    declarationOrigin,
    GLOBAL_OBJECT_NAMES,
    isTopLevelWindow,
    libraryInterfaceType,
    constInitializerOf,
} from "./symbols.js";
import { searchParamsMutators } from "./search-params.js";
import { foldMathCall, mathMemberCall } from "./math-intrinsics.js";
import type { Value } from "./types.js";
import { staticStringValue } from "./types.js";
import {
    NATIVE_MAX_TOUCH_POINTS_CPP,
    NATIVE_USER_AGENT,
} from "../native-navigator.js";
import {
    computedStyleElement,
    documentVisibilityAvailable,
    isDocumentFocusCall,
    isDocumentVisibilityRead,
} from "./window-events.js";
import { stringLiteral } from "../cpp-literals.js";
import { documentLookupId } from "../ui-selector.js";
import { HOST_PRIMARY_CANVAS_ID } from "../host-primary-canvas.js";
import {
    isNullable,
    presentMembers,
    isVoid,
    callSignatures,
    holdsOnly,
    inheritsFrom,
    isEmptyObjectType,
    unionMembers,
} from "./type-facts.js";
import {
    programObservations,
    type MemberDefinition,
} from "./program-observations.js";
import { openHolder, writtenHolders } from "./written-holders.js";
import { constObjectLiteral } from "./fresh-records.js";

/**
 * The global `parseFloat`, in either of the two spellings a scene writes.
 *
 * ES2015 put the SAME function object on `Number` -- `Number.parseFloat ===
 * parseFloat` is true by specification -- so a scene naming the qualified
 * form is naming this function, not a second one, and the two must lower
 * identically. Both spellings are proved against the default library, so a
 * scene's own local `parseFloat`, or its own `Number`, still lowers as
 * itself.
 */
export function isParseFloatCallee(
    callee: ts.Expression,
    context: Pick<LoweringServices, "libraryGlobal" | "checker">,
): boolean {
    return isNumberParserCallee(callee, context, "parseFloat");
}

export function isNumberParserCallee(
    callee: ts.Expression,
    context: Pick<LoweringServices, "libraryGlobal" | "checker">,
    method: "parseFloat" | "parseInt",
): boolean {
    return (
        context.libraryGlobal(callee) === method ||
        isLibraryStatic(context.checker, callee, "Number", method)
    );
}

const NATIVE_DOM_BRIDGE_KINDS = new EmissionSet<Value["kind"]>([
    "record",
    "audio-engine",
    "audio-element",
    "audio-buffer",
    "audio-context",
    "audio-node",
    "audio-param",
    "media-stream",
    "media-stream-track",
    "blob",
    "data",
    "file",
    "file-list",
    "file-reader",
    "object-url",
    "static-fetch-response",
    "platform-keyboard-event",
    "platform-mouse-event",
    "touch",
    "custom-event",
    "dom-event",
    "ui-element",
    "worker",
    "worker-scope",
    "worker-message-event",
    "worker-error-event",
    "worker-media-query",
    "worker-mutation-observer",
    "offscreen-canvas",
    "message-port",
    "message-channel",
]);

/** DOM-declared classes with native runtime values (`web-platform.ts`). */
const NATIVE_PLATFORM_CLASSES: ReadonlySet<string> = new Set([
    "MediaRecorder",
    "MediaStream",
    "AbortController",
    "AbortSignal",
    "DOMException",
    "URL",
    "Blob",
    "FormData",
]);

/** A browser value the fold spells as a literal: a number, string, boolean, null or undefined. */
export function isPrimitiveBrowserValue(
    value: NonNullable<Value["browserValue"]>,
): boolean {
    return ["number", "boolean", "string", "null", "undefined"].includes(
        value.kind,
    );
}

/**
 * Members of the browser's global object the native realm does not have. A
 * feature test reads each as a browser without that feature does, as
 * `undefined`, so the program takes its own fallback: the File System
 * Access pickers fall back to the download anchor and file input the
 * browser-file bridge lowers.
 */
const ABSENT_GLOBAL_MEMBERS: ReadonlySet<string> = new Set([
    "showDirectoryPicker",
    "showOpenFilePicker",
    "showSaveFilePicker",
]);

/** The durable storage globals the PAL owns: Web Storage and IndexedDB. */
const STORAGE_GLOBALS: ReadonlySet<string> = new Set([
    "localStorage",
    "sessionStorage",
    "indexedDB",
]);

/** The object model of those globals (`web-storage.ts`, `indexed-db.ts`). */
const STORAGE_TYPES: ReadonlySet<string> = new Set([
    "Storage",
    "IDBFactory",
    "IDBOpenDBRequest",
    "IDBRequest",
    "IDBDatabase",
    "IDBTransaction",
    "IDBObjectStore",
    "IDBCursorWithValue",
]);

/**
 * An expression past its wrappers and awaits, recording nothing: the flow
 * scan reads values the program may never lower, which the evaluator's
 * unwrap would count as awaits the program suspends at.
 */
function settledOperand(expression: ts.Expression): ts.Expression {
    return unwrapExpression(expression, { await: true });
}

/**
 * Where the program lets values that may be the global object go: whether
 * one is given as an open type, and the types such values have.
 */
interface GlobalObjectFlows {
    readonly escapes: boolean;
    readonly carriers: ReadonlySet<ts.Type>;
    /** The variables given such a value: their reads are such values. */
    readonly bindings: ReadonlySet<ts.Symbol>;
}

/**
 * What a given value's operand is, whichever flows are asked
 * (`globalObjectFlows`): computed when first read.
 */
interface GivenOperand {
    readonly operand: ts.Expression;
    global?: boolean;
    type?: ts.Type;
    /** The variable the value is given to, if any (`givenVariable`). */
    given?: { readonly variable: ts.Symbol | undefined };
}

export function isAbsentWindowMember(name: string): boolean {
    return ABSENT_GLOBAL_MEMBERS.has(name);
}

/**
 * A browser value with a native spelling: a primitive, or the deployment
 * query bag, which a read the fold cannot answer parses natively
 * (`deploymentSearchParamsValue`). A rect or the primary canvas has none.
 */
function hasNativeSpelling(value: NonNullable<Value["browserValue"]>): boolean {
    return isPrimitiveBrowserValue(value) || value.kind === "search-params";
}

interface BrowserErasureContext extends Pick<
    LoweringServices,
    | "isNativeWorkerExpression"
    | "isModuleRelativeAssetCall"
    | "dynamicBindings"
    | "unwrap"
    | "canvasSizeProperty"
    | "isCanvasElement"
    | "bindings"
    | "resolveThisField"
    | "libraryGlobal"
    | "checker"
    | "dataTypes"
    | "erasedBrowserExpressions"
    | "isNativeHostUiLookup"
    | "isNativeUiValueExpression"
    | "platformDocumentHidden"
    | "defaultEngine"
    | "evaluationOrder"
    | "referenceSearch"
    | "options"
    | "constantInitializer"
    | "moduleFunctionDeclaration"
    | "sourceFiles"
    | "sourceFile"
    | "symbols"
    | "program"
> {}

/**
 * Each program's primary canvas ids, keyed by its entry: a fact of the
 * parsed program, so a replay or a declined probe keeps it.
 */
const primaryCanvasIdsByEntry = new WeakMap<
    ts.SourceFile,
    { ids: ReadonlySet<string>; implicit: ReadonlySet<ts.CallExpression> }
>();

/**
 * What the engine canvas ids read of a program: its files and their
 * symbols, and whether a host page authors its canvas. The entry compiler
 * passes its lowering services; the IR builds one from its program.
 */
export interface PrimaryCanvasContext {
    readonly checker: ts.TypeChecker;
    readonly sourceFile: ts.SourceFile;
    sourceFiles(): readonly ts.SourceFile[];
    readonly symbols: Pick<CompilerSymbols, "valueSymbol" | "importedName">;
    unwrap(expression: ts.Expression): ts.Expression;
    readonly options: Pick<ResolvedCompileOptions, "hostPage">;
}

/**
 * The ids a document lookup finds the native primary canvas by:
 * the ids the program looks up the canvas it hands `createEngine` by,
 * followed through constant bindings and through the parameters of the
 * local functions that pass the canvas on. A program whose engine canvas
 * comes from anywhere else finds the primary canvas by the host page's
 * own id.
 */
export function primaryCanvasIds(
    context: PrimaryCanvasContext,
): ReadonlySet<string> {
    const ids = engineCanvasIds(context);
    return ids.size > 0 ? ids : new Set([HOST_PRIMARY_CANVAS_ID]);
}

/**
 * The document ids whose lookups flow into the expression `pick` takes from
 * a program call, followed through constant bindings and through the
 * parameters of the local functions that pass the element on.
 */
function documentIdsReaching(
    context: PrimaryCanvasContext,
    pick: (call: ts.CallExpression) => ts.Expression | undefined,
    lookup: (value: ts.Expression) => string | undefined = (value) =>
        elementIdLookup(context, value),
): Set<string> {
    const calls: ts.CallExpression[] = [];
    for (const file of context.sourceFiles()) {
        if (file.isDeclarationFile) continue;
        forEachAnalysisNode(file, (node) => {
            if (ts.isCallExpression(node)) calls.push(node);
        });
    }
    const ids = new Set<string>();
    const seen = new Set<ts.Node>();
    const collect = (expression: ts.Expression): void => {
        const value = context.unwrap(expression);
        if (seen.has(value)) return;
        seen.add(value);
        const id = lookup(value);
        if (id !== undefined) {
            ids.add(id);
            return;
        }
        if (!ts.isIdentifier(value)) return;
        const bound = constInitializer(context, value);
        if (bound) {
            collect(bound);
            return;
        }
        const parameter = context.symbols.valueSymbol(value)?.valueDeclaration;
        if (!parameter || !ts.isParameter(parameter)) return;
        const owner = parameter.parent;
        const index = owner.parameters.indexOf(parameter);
        const name = ts.isFunctionDeclaration(owner)
            ? owner.name
            : (ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) &&
                ts.isVariableDeclaration(owner.parent) &&
                ts.isIdentifier(owner.parent.name)
              ? owner.parent.name
              : undefined;
        const target = name && context.symbols.valueSymbol(name);
        if (!target) return;
        for (const call of calls) {
            const callee = context.unwrap(call.expression);
            const argument = call.arguments[index];
            if (
                argument &&
                ts.isIdentifier(callee) &&
                context.symbols.valueSymbol(callee) === target
            )
                collect(argument);
        }
    };
    for (const call of calls) {
        const picked = pick(call);
        if (picked) collect(picked);
    }
    return ids;
}

function engineCanvasLookups(context: PrimaryCanvasContext) {
    const cached = primaryCanvasIdsByEntry.get(context.sourceFile);
    if (cached) return cached;
    const implicit = new Set<ts.CallExpression>();
    const ids = documentIdsReaching(
        context,
        (call) =>
            context.symbols.importedName(call.expression) === "createEngine"
                ? call.arguments[0]
                : undefined,
        (value) => {
            if (ts.isCallExpression(value)) {
                if (
                    isLibraryStatic(
                        context.checker,
                        context.unwrap(value.expression),
                        "document",
                        "querySelector",
                    ) &&
                    value.arguments.length === 1 &&
                    lookupText(context, argumentAt(value, 0)) === "canvas"
                )
                    implicit.add(value);
            }
            return elementIdLookup(context, value);
        },
    );
    const result = { ids, implicit };
    primaryCanvasIdsByEntry.set(context.sourceFile, result);
    return result;
}

function hasImplicitCanvasHost(context: PrimaryCanvasContext): boolean {
    return context.options.hostPage === undefined;
}

/** A bare canvas query reaching createEngine selects the implicit host canvas only without an authored canvas. */
export function isImplicitPrimaryCanvasLookup(
    context: PrimaryCanvasContext,
    call: ts.CallExpression,
): boolean {
    return (
        engineCanvasLookups(context).implicit.has(call) &&
        hasImplicitCanvasHost(context)
    );
}

/**
 * The engine canvases a window application's main creates in its window
 * document before the entry runs: the engine canvas ids no host element
 * stands for, at most one.
 */
export function implicitEngineCanvasIds(
    context: PrimaryCanvasContext,
    hostElementIds: Pick<ReadonlySet<string>, "has">,
    fail: (message: string) => never,
): string[] {
    const ids = [...engineCanvasIds(context)].filter(
        (id) => !hostElementIds.has(id),
    );
    if (ids.length > 1)
        fail(
            "Multiple implicit engine canvases require explicit host elements.",
        );
    return ids;
}

/** Engine canvas IDs, including the host's default for a proven bare canvas lookup. */
export function engineCanvasIds(
    context: PrimaryCanvasContext,
): ReadonlySet<string> {
    const { ids, implicit } = engineCanvasLookups(context);
    return implicit.size > 0 && hasImplicitCanvasHost(context)
        ? new Set([...ids, HOST_PRIMARY_CANVAS_ID])
        : ids;
}

const canvasContextIdsByEntry = new WeakMap<
    ts.SourceFile,
    ReadonlySet<string>
>();

/** Document IDs whose elements the program asks for a 2D context. */
export function canvasContextIds(
    context: PrimaryCanvasContext,
): ReadonlySet<string> {
    const cached = canvasContextIdsByEntry.get(context.sourceFile);
    if (cached) return cached;
    const ids = documentIdsReaching(context, (call) => {
        const callee = namedMember(
            context.checker,
            context.unwrap(call.expression),
        );
        const [kind] = call.arguments;
        return callee?.name === "getContext" &&
            kind !== undefined &&
            stringLiteralText(context.unwrap(kind)) === "2d"
            ? callee.expression
            : undefined;
    });
    canvasContextIdsByEntry.set(context.sourceFile, ids);
    return ids;
}

/**
 * The id a library `document.getElementById`/`querySelector` call finds one
 * element by (`documentLookupId`), its argument's text read by `textOf`.
 */
export function documentLookupCallId(
    context: Pick<LoweringServices, "checker" | "unwrap">,
    expression: ts.Expression,
    textOf: (argument: ts.Expression) => string | undefined,
): string | undefined {
    if (!ts.isCallExpression(expression) || expression.arguments.length !== 1)
        return undefined;
    const callee = libraryStaticMember(
        context.checker,
        context.unwrap(expression.expression),
    );
    if (
        callee?.owner !== "document" ||
        (callee.name !== "getElementById" && callee.name !== "querySelector")
    )
        return undefined;
    const text = textOf(argumentAt(expression, 0));
    return text === undefined ? undefined : documentLookupId(callee.name, text);
}

/** The id a library document lookup of one element looks up, read without a scope. */
function elementIdLookup(
    context: PrimaryCanvasContext,
    expression: ts.Expression,
): string | undefined {
    return documentLookupCallId(context, expression, (argument) =>
        lookupText(context, argument),
    );
}

function lookupText(context: PrimaryCanvasContext, argument: ts.Expression) {
    const value = context.unwrap(argument);
    const literal = ts.isIdentifier(value)
        ? constInitializer(context, value)
        : value;
    return literal && stringLiteralText(literal);
}

/**
 * The initializer a `const` binding was declared with, read from its
 * declaration alone: the program scan above runs outside any scope.
 */
export function constInitializer(
    context: Pick<LoweringServices, "checker" | "unwrap">,
    identifier: ts.Identifier,
): ts.Expression | undefined {
    const initializer = constInitializerOf(context.checker, identifier);
    return initializer && context.unwrap(initializer);
}

/**
 * What walking a helper body produced: a value it returned, or the fact
 * that control ran off the end without returning one.
 *
 * The two are different answers and the caller acts on them differently --
 * a taken `if` that falls through continues to the statements after it --
 * so they are separated here rather than both spelled `undefined`, which
 * this evaluator reserves for "cannot fold".
 */
type HelperOutcome =
    | { returned: true; value: NonNullable<Value["browserValue"]> }
    | { returned: false };

export type BrowserGlobalContext = Pick<
    BrowserErasureContext,
    "unwrap" | "libraryGlobal" | "checker"
>;

export function browserEnvironmentPropertyValue(
    context: BrowserGlobalContext & Pick<LoweringServices, "options">,
    expression: ts.Expression,
): Value | undefined {
    const unwrapped = context.unwrap(expression);
    if (!ts.isPropertyAccessExpression(unwrapped)) return undefined;
    const owner = browserEnvironmentValue(context, unwrapped.expression);
    return owner?.recordProperties?.[unwrapped.name.text];
}

function nativeNavigatorProperties(): Record<string, Value> {
    const graphics = "bbl::pal::WorkerRealm::current().graphics_identity()";
    return {
        language: { kind: "string", cpp: "bbl::preferred_language()" },
        userAgent: staticStringValue(NATIVE_USER_AGENT, stringLiteral),
        maxTouchPoints: { kind: "number", cpp: NATIVE_MAX_TOUCH_POINTS_CPP },
        platform: { kind: "string", cpp: "bbl::native_platform()" },
        hardwareConcurrency: {
            kind: "number",
            cpp: "bbl::logical_processor_count()",
        },
        onLine: { kind: "boolean", cpp: "true", staticBoolean: true },
        userAgentData: undefinedValue(),
        deviceMemory: undefinedValue(),
        gpu: gpuValue(graphics),
        clipboard: {
            kind: "record",
            cpp: "",
            truthinessCpp: "true",
            recordProperties: {
                writeText: {
                    kind: "callback",
                    cpp: "",
                    hostFunction: "clipboard-write",
                },
            },
        },
    };
}

/** Native environment properties can travel through an aliased host object. */
export function browserEnvironmentValue(
    context: BrowserGlobalContext & Pick<LoweringServices, "options">,
    expression: ts.Expression,
): Value | undefined {
    const global = context.libraryGlobal(expression);
    if (global === "performance")
        return {
            kind: "record",
            cpp: "",
            truthinessCpp: "true",
            objectIdentityCpp: "bbl::native_performance_identity()",
            recordProperties: {
                memory: undefinedValue(),
                now: {
                    kind: "data",
                    cpp: "bbl::pal::performance_milliseconds",
                    dataType: {
                        kind: "function",
                        parameters: [],
                        result: { kind: "number" },
                    },
                },
                timeOrigin: {
                    kind: "number",
                    cpp: "bbl::pal::performance_time_origin()",
                },
            },
        };
    if (global !== "navigator") return undefined;
    return {
        kind: "record",
        cpp: "",
        truthinessCpp: "true",
        objectIdentityCpp: "bbl::native_navigator_identity()",
        recordProperties: nativeNavigatorProperties(),
    };
}

export function browserDeploymentValue(
    context: BrowserGlobalContext & Pick<LoweringServices, "options">,
    expression: ts.Expression,
): string | boolean | null | undefined {
    const unwrapped = context.unwrap(expression);
    if (!ts.isPropertyAccessExpression(unwrapped)) return undefined;
    if (
        context.libraryGlobal(unwrapped.expression) === "location" &&
        [
            "origin",
            "href",
            "pathname",
            "search",
            "hash",
            "host",
            "hostname",
            "port",
            "protocol",
        ].includes(unwrapped.name.text)
    ) {
        if (
            context.options.runtimeLocationSearch &&
            ["search", "href"].includes(unwrapped.name.text)
        )
            return undefined;
        const url = deploymentUrl(context.options);
        url.search = context.options.search;
        return url[
            unwrapped.name.text as
                | "origin"
                | "href"
                | "pathname"
                | "search"
                | "hash"
                | "host"
                | "hostname"
                | "port"
                | "protocol"
        ];
    }
    const env = unwrapped.expression;
    if (
        ts.isPropertyAccessExpression(env) &&
        env.name.text === "env" &&
        ts.isMetaProperty(env.expression) &&
        env.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
        env.expression.name.text === "meta"
    ) {
        switch (unwrapped.name.text) {
            case "BASE_URL":
                return deploymentUrl(context.options).pathname;
            case "MODE":
                return "production";
            case "PROD":
                return true;
            case "DEV":
            case "SSR":
                return false;
        }
        const values = context.options.environment;
        return values && Object.hasOwn(values, unwrapped.name.text)
            ? values[unwrapped.name.text]!
            : null;
    }
    return undefined;
}

interface BrowserEvaluation {
    values: Map<ts.Expression, Value["browserValue"]>;
    browserOnly: Map<ts.Expression, boolean>;
}

export class BrowserErasure {
    public constructor(private readonly context: BrowserErasureContext) {}

    /**
     * Helper bodies currently being evaluated, innermost last, each with
     * the `const` bindings its own statements have made so far.
     *
     * A body on this stack is also the recursion guard: a helper that
     * calls itself, directly or through another, finds its own body here
     * and answers nothing rather than running forever.
     */
    private readonly helperBodies: {
        body: ts.Block;
        bindings: Map<string, NonNullable<Value["browserValue"]>>;
    }[] = emissionArray([]);

    /**
     * What each helper body answered, once. A zero-argument module helper
     * over the fixed reference query has one answer per generation, and
     * `isBrowserOnlyExpression` asks about the same call many times while
     * an expression is lowered.
     */
    private readonly helperResults = new EmissionMap<
        ts.FunctionDeclaration,
        Value["browserValue"] | undefined
    >();

    private readonly browserUtilitySources = new EmissionMap<
        ts.SourceFile,
        boolean
    >();

    /**
     * Whether a callback only reports: its body observes or mutates browser
     * state and nothing else.
     *
     * The entry reporter and `setTimeout`'s browser-only arm ask this of the
     * same shapes, so it is one question with one answer.
     *
     * NOT `statementIsBrowserOnly`, which looks deeper but answers a
     * different question: it is what decides whether a statement inside a
     * RETAINED function may be erased, and it deliberately excludes console
     * and document so an unresolved guard stays a refusal rather than
     * swallowing a nested call. Reporting is exactly what those globals do.
     */
    public isBrowserOnlyHandler(
        handler: ts.Expression,
        ownedRejection = false,
    ): boolean {
        return hasOnlyReportingEffects(this.context.checker, handler, {
            ownedRejection,
            allowReportingDom: ownedRejection && !this.context.options.workers,
            isUnobservedWrite: (expression) =>
                this.isBrowserOnlyExpression(expression),
        });
    }
    /**
     * An imported helper with no route to Babylon and no native input can
     * only observe or mutate browser state. Erasing the call as one unit is
     * both safer and more faithful than trying to lower implementation
     * details such as fetch wrappers, streams, timers, and DOM progress UI.
     *
     * The two guards are deliberately conservative: every explicit argument
     * must be a browser value or literal configuration, and the declaration's
     * entire module must reach no Babylon import. A helper receiving an engine,
     * mesh, runtime data, or callback therefore stays on the ordinary inliner.
     */
    public isBrowserOnlyLocalCall(call: ts.CallExpression): boolean {
        // A helper receiving retained controls has native effects even when
        // its returned interface consists entirely of void methods (focus,
        // navigation, click). Do not erase that interface as browser chrome.
        let writesOnlyCanvasMetadata = false;
        if (
            call.arguments.some((argument, index) => {
                const global = this.context.libraryGlobal(argument);
                if (global === "document" || global === "window") return true;
                if (
                    this.context.isCanvasElement(argument) &&
                    writesUnobservedCanvasMetadata(
                        this.context.checker,
                        this.context.sourceFiles(),
                        call,
                        index,
                        this.context.options.hostPage?.hostUi,
                    )
                ) {
                    writesOnlyCanvasMetadata = true;
                    return false;
                }
                if (this.context.isNativeUiValueExpression(argument))
                    return true;
                const value = this.context.unwrap(argument);
                const type = ts.isIdentifier(value)
                    ? this.context.bindings.lookupOptional(value)?.dataType
                    : undefined;
                return (
                    type?.kind === "event-target" ||
                    (type?.kind === "vector" &&
                        type.element.kind === "handle" &&
                        type.element.handle === "ui-element")
                );
            })
        )
            return false;
        const callee = this.context.unwrap(call.expression);
        if (
            namedMember(this.context.checker, callee) &&
            this.isBrowserOnlyNullableClassFactoryCall(call)
        ) {
            return true;
        }
        if (!ts.isIdentifier(callee)) return false;
        const declaration = this.context.symbols
            .valueSymbol(callee)
            ?.declarations?.find(ts.isFunctionDeclaration);
        if (!declaration?.body) return false;
        const resultType = this.context.checker.getTypeAtLocation(call);
        // An async browser setup helper exposes `Promise<void>` at the call
        // site, but its observable result after the surrounding `await` is
        // still void. Inspect the promised value rather than rejecting the
        // Promise object's own `then`/`catch` surface as native application
        // data.
        const observableResult =
            this.context.checker.getAwaitedType(resultType) ?? resultType;
        if ((observableResult.flags & ts.TypeFlags.Object) !== 0) {
            const directlyDom =
                declaredInDomLibrary(observableResult.symbol) ||
                declaredInDomLibrary(observableResult.aliasSymbol);
            if (!directlyDom) {
                const carriesNativeData = observableResult
                    .getProperties()
                    .some((property) => {
                        const declaration =
                            property.valueDeclaration ??
                            property.declarations?.[0];
                        if (!declaration) return false;
                        const propertyType =
                            this.context.checker.getTypeOfSymbolAtLocation(
                                property,
                                declaration,
                            );
                        return (
                            callSignatures(
                                this.context.checker,
                                propertyType,
                                "exact",
                            ).length === 0 &&
                            this.context.dataTypes.fromTsType(
                                propertyType,
                                declaration,
                            ) !== undefined
                        );
                    });
                if (carriesNativeData) {
                    // A DOM-using helper may still return an application
                    // record whose native fields are polled later (the
                    // platformer input controller). Erase its DOM statements
                    // individually rather than tainting the whole object.
                    return false;
                }
                // A void method signature does not prove its effects are
                // browser-only. Only the existing whole-body metadata proof
                // permits erasing an otherwise represented method record.
                if (
                    writesOnlyCanvasMetadata &&
                    observableResult.getProperties().length > 0 &&
                    observableResult.getProperties().every((property) => {
                        const site =
                            property.valueDeclaration ??
                            property.declarations?.[0];
                        if (!site) return false;
                        const signatures = callSignatures(
                            this.context.checker,
                            this.context.checker.getTypeOfSymbolAtLocation(
                                property,
                                site,
                            ),
                            "exact",
                        );
                        return (
                            signatures.length > 0 &&
                            signatures.every((signature) =>
                                isVoid(
                                    this.context.checker.getReturnTypeOfSignature(
                                        signature,
                                    ),
                                ),
                            )
                        );
                    })
                )
                    return true;
            }
        }
        const hasBrowserInput = call.arguments.some((argument) => {
            if (!this.isBrowserOnlyExpression(argument)) return false;
            const value = this.evaluateBrowserValue(argument);
            // A query-resolved primitive is ordinary input to a helper,
            // including helpers in modules with no Babylon imports.
            return (
                !value ||
                (!isPrimitiveBrowserValue(value) &&
                    value.kind !== "search-params")
            );
        });
        const returnsVoid = isVoid(observableResult);
        if (
            !hasBrowserInput ||
            (!returnsVoid &&
                !call.arguments.every((argument) =>
                    this.isBrowserHelperArgument(argument),
                ))
        ) {
            return false;
        }
        const source = declaration.getSourceFile();
        return this.isBrowserUtilitySource(source);
    }

    /**
     * A static factory for a nullable DOM-only class has no native object to
     * construct. This recognizes the deliberately narrow shape used by
     * optional browser overlays: the class lives in a module with no Babylon
     * imports, owns at least one DOM field, and exposes no native-readable
     * public state (only void methods).
     */
    public isBrowserOnlyNullableClassFactoryCall(
        call: ts.CallExpression,
    ): boolean {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (!callee) return false;
        const found = staticClassMember(
            this.context.checker,
            this.context.unwrap(callee.expression),
            callee,
        );
        const method = found?.table.staticMethods.get(found.name);
        if (!found || !method?.body) return false;
        const { declaration } = found.table;

        const result = this.context.checker.getAwaitedType(
            this.context.checker.getTypeAtLocation(call),
        );
        if (!result || (result.flags & ts.TypeFlags.Union) === 0) {
            return false;
        }
        const nullable = isNullable(result);
        const concrete = presentMembers(result);
        if (
            !nullable ||
            concrete.length !== 1 ||
            !(concrete[0]!.symbol?.declarations ?? []).includes(declaration)
        ) {
            return false;
        }

        const isPrivateOrProtected = (member: ts.ClassElement): boolean =>
            (ts.getCombinedModifierFlags(member) &
                (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !==
            0;
        const domOwned = declaration.members.some(
            (member) =>
                ts.isPropertyDeclaration(member) &&
                this.typeComesFromDom(
                    this.context.checker.getTypeAtLocation(member),
                ),
        );
        if (!domOwned) return false;

        // Retained canvases are part of the native UI surface. Do not classify
        // a helper which owns one as a browser-only decoration merely because
        // its public API happens to be write-only. Such helpers (for example a
        // decoded pixel-art HUD) must pass through ordinary class lowering so
        // their bounded Canvas2D calls can be rewritten onto the PAL.
        const ownsRetainedCanvas = declaration.members.some((member) => {
            if (!ts.isPropertyDeclaration(member)) return false;
            const type = this.context.checker.getTypeAtLocation(member);
            const members =
                (type.flags & ts.TypeFlags.Union) !== 0
                    ? (type as ts.UnionType).types
                    : [type];
            return members.some((candidate) => {
                const name = candidate.getSymbol()?.getName();
                return (
                    name === "HTMLCanvasElement" ||
                    name === "OffscreenCanvas" ||
                    name === "CanvasRenderingContext2D"
                );
            });
        });
        if (ownsRetainedCanvas) return false;

        const publicSurfaceIsWriteOnly = declaration.members.every((member) => {
            if (
                isStaticMember(member) ||
                isPrivateOrProtected(member) ||
                ts.isConstructorDeclaration(member)
            ) {
                return true;
            }
            if (!ts.isMethodDeclaration(member)) return false;
            const signature =
                this.context.checker.getSignatureFromDeclaration(member);
            return (
                signature !== undefined &&
                isVoid(this.context.checker.getReturnTypeOfSignature(signature))
            );
        });
        return (
            publicSurfaceIsWriteOnly &&
            this.isBrowserUtilitySource(declaration.getSourceFile())
        );
    }

    private typeComesFromDom(type: ts.Type): boolean {
        const members =
            (type.flags & ts.TypeFlags.Union) !== 0
                ? (type as ts.UnionType).types
                : [type];
        return members.some((member) => declaredInDomLibrary(member.symbol));
    }

    private isBrowserUtilitySource(source: ts.SourceFile): boolean {
        const cached = this.browserUtilitySources.get(source);
        if (cached !== undefined) return cached;
        let reachesBabylon = false;
        const visit = (root: ts.Node): void =>
            forEachAnalysisNode(root, (node) => {
                if (reachesBabylon) return "skip";
                if (
                    ts.isIdentifier(node) &&
                    this.context.symbols.importedName(node) !== undefined
                ) {
                    reachesBabylon = true;
                    return "skip";
                }
            });
        visit(source);
        const browserOnly = !reachesBabylon;
        this.browserUtilitySources.set(source, browserOnly);
        return browserOnly;
    }

    private isBrowserHelperArgument(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        if (this.isBrowserOnlyExpression(unwrapped)) return true;
        if (
            ts.isStringLiteral(unwrapped) ||
            ts.isNumericLiteral(unwrapped) ||
            unwrapped.kind === ts.SyntaxKind.TrueKeyword ||
            unwrapped.kind === ts.SyntaxKind.FalseKeyword ||
            unwrapped.kind === ts.SyntaxKind.NullKeyword
        ) {
            return true;
        }
        if (ts.isObjectLiteralExpression(unwrapped)) {
            return (
                plainDataMembers(unwrapped)?.every(
                    (member) =>
                        member.kind === "property" &&
                        this.isBrowserHelperArgument(member.value),
                ) ?? false
            );
        }
        if (ts.isArrayLiteralExpression(unwrapped)) {
            return unwrapped.elements.every(
                (element) =>
                    ts.isExpression(element) &&
                    this.isBrowserHelperArgument(element),
            );
        }
        return false;
    }

    public isBrowserOnlyExpression(expression: ts.Expression): boolean {
        // An operand the expression may yield that lowers natively keeps it native.
        if (
            valueOperands(expression, this.context.unwrap).some(
                (candidate) =>
                    (ts.isCallExpression(candidate) &&
                        (this.context.isModuleRelativeAssetCall(candidate) ||
                            (this.context.options.deferredCapabilities &&
                                deferredCapabilityDescriptor(
                                    this.context.checker,
                                    candidate,
                                )))) ||
                    hasDomLowering(this.context.checker, candidate),
            )
        )
            return false;
        return this.isBrowserOnlyNode(expression);
    }

    /**
     * Whether a receiver is positively browser state, so a DOM call on it may
     * erase: rooted at a library global, a value the deployment answers, a
     * browser binding or field, a classified browser helper's result, or a
     * library construction. A receiver this walk cannot classify is not.
     */
    public isBrowserOwner(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        if (
            ts.isMetaProperty(unwrapped) ||
            this.browserValueOf(unwrapped) !== undefined
        )
            return true;
        if (isOperandSelection(unwrapped))
            return valueOperands(unwrapped, this.context.unwrap).every(
                (operand) => this.isBrowserOwner(operand),
            );
        if (ts.isIdentifier(unwrapped)) {
            if (this.context.libraryGlobal(unwrapped) !== undefined)
                return true;
            const bound = this.context.bindings.lookupOptional(unwrapped);
            if (bound)
                return (
                    bound.kind === "browser" ||
                    (bound.kind === "node-particle-2d-binding" &&
                        !bound.nodeParticleLive)
                );
            const declaration =
                this.context.symbols.valueSymbol(unwrapped)?.valueDeclaration;
            return (
                declaration !== undefined &&
                ts.isVariableDeclaration(declaration) &&
                declaration.initializer !== undefined &&
                declaration.initializer !== unwrapped &&
                this.isBrowserOwner(declaration.initializer)
            );
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.expression.kind === ts.SyntaxKind.ThisKeyword
        )
            return (
                this.context.resolveThisField(unwrapped.name.text)?.kind ===
                "browser"
            );
        if (
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
        )
            return (
                this.browserRecordField(unwrapped) !== undefined ||
                this.isBrowserOwner(unwrapped.expression)
            );
        if (ts.isNewExpression(unwrapped))
            return (
                this.context.libraryGlobal(unwrapped.expression) !== undefined
            );
        if (!ts.isCallExpression(unwrapped)) return false;
        const callee = this.context.unwrap(unwrapped.expression);
        if (isMemberAccess(callee))
            return this.isBrowserOwner(callee.expression);
        return (
            this.context.libraryGlobal(callee) !== undefined ||
            this.isBrowserOnlyLocalCall(unwrapped) ||
            this.isBrowserOnlyNullableClassFactoryCall(unwrapped) ||
            this.evaluateBrowserHelperCall(unwrapped) !== undefined
        );
    }

    /**
     * The browser value a compile-time record holds in the field a read
     * names (a record parameter's `deps.canvas`, nested records too): the
     * read erases as a name bound to that value does.
     */
    public browserRecordField(expression: ts.Expression): Value | undefined {
        const field = ts.isPropertyAccessExpression(expression)
            ? this.recordField(expression)
            : undefined;
        return field?.kind === "browser" ? field : undefined;
    }

    /** The value a bound record, or a record field of one, holds in a field. */
    private recordField(
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const receiver = this.context.unwrap(expression.expression);
        const record = ts.isIdentifier(receiver)
            ? this.context.bindings.lookupOptional(receiver)
            : ts.isPropertyAccessExpression(receiver)
              ? this.recordField(receiver)
              : undefined;
        return record?.recordProperties?.[expression.name.text];
    }

    public isBrowserDomValue(expression: ts.Expression): boolean {
        const type = this.context.checker.getTypeAtLocation(expression);
        const members =
            (type.flags & ts.TypeFlags.Union) !== 0
                ? (type as ts.UnionType).types
                : [type];
        // Gamepads and touches are platform values the native input model reads.
        if (
            members.some((member) => {
                const handle = platformHandleKind(member);
                return (
                    (handle !== undefined &&
                        isInputSnapshotHandleKind(handle)) ||
                    isTouchListType(member)
                );
            })
        ) {
            return false;
        }
        const directlyDom = members.some(
            (member) =>
                declaredInDomLibrary(member.symbol) ||
                picksElementMembers(this.context.checker, member),
        );
        if (directlyDom) return true;
        const unwrapped = this.context.unwrap(expression);
        if (ts.isIdentifier(unwrapped)) {
            const bound = this.context.bindings.lookupOptional(unwrapped);
            if (
                bound &&
                bound.kind !== "browser" &&
                (bound.kind !== "node-particle-2d-binding" ||
                    bound.nodeParticleLive)
            ) {
                // A local function can bridge DOM setup and return an ordinary
                // native record. Once that record is bound, its data fields do
                // not become browser-only merely because the initializer also
                // registered DOM listeners.
                return false;
            }
            const declaration =
                this.context.symbols.valueSymbol(unwrapped)?.valueDeclaration;
            if (
                declaration &&
                ts.isVariableDeclaration(declaration) &&
                declaration.initializer &&
                declaration.initializer !== unwrapped &&
                this.isBrowserOnlyExpression(declaration.initializer)
            ) {
                return true;
            }
        }
        return (
            (ts.isPropertyAccessExpression(unwrapped) ||
                ts.isElementAccessExpression(unwrapped)) &&
            this.isBrowserDomValue(unwrapped.expression)
        );
    }

    public evaluateBrowserValue(
        expression: ts.Expression,
    ): Value["browserValue"] | undefined {
        const value = this.browserValueOf(expression);
        this.recordBrowserExpression(expression);
        return value;
    }

    private recordBrowserExpression(expression: ts.Expression): void {
        this.context.erasedBrowserExpressions.add(
            this.context.unwrap(expression).pos,
        );
    }

    /** Platform-backed browser APIs that remain ordinary expression values. */
    public isPrimaryCanvas2DContextCall(call: ts.CallExpression): boolean {
        return this.isPrimaryCanvas2DContext(call, (expression) =>
            this.evaluateBrowserValue(expression),
        );
    }

    /** A real DOM RAF call, preserving ordinary lexical shadowing. */
    public isDefaultRequestAnimationFrameCall(
        call: ts.CallExpression,
    ): boolean {
        return (
            this.context.libraryGlobal(call.expression) ===
            "requestAnimationFrame"
        );
    }

    /**
     * A durable storage global -- `localStorage`, `sessionStorage` or
     * `indexedDB` -- or a value of its object model, or a read or call on
     * one. Spelled through the same global recognizer as every other host
     * object, so `window.localStorage` and a lexical shadow answer correctly.
     */
    private isStorageExpression(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        const global = this.context.libraryGlobal(unwrapped);
        if (global && STORAGE_GLOBALS.has(global)) return true;
        const type = this.context.checker.getNonNullableType(
            this.context.checker.getTypeAtLocation(unwrapped),
        );
        const name = libraryName(type);
        if (name && STORAGE_TYPES.has(name)) return true;
        if (
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
        ) {
            return this.isStorageExpression(unwrapped.expression);
        }
        if (ts.isCallExpression(unwrapped)) {
            return this.isStorageExpression(unwrapped.expression);
        }
        return false;
    }

    /**
     * `setTimeout(callback, delay)` -- bare or through `window`. The frame
     * conductor implements it (`compileDeferredCallback`), which is what
     * lets a scene's own freeze (`setTimeout(() => stopEngine(engine), 0)`)
     * reach the native loop instead of being silently dropped.
     */
    public isDeferredCallbackCall(call: ts.CallExpression): boolean {
        return this.context.libraryGlobal(call.expression) === "setTimeout";
    }

    /**
     * A call of one of the timer functions the frame conductor implements,
     * bare or through the global object. Every other `window.*` call
     * erases, because the browser service behind it has no native
     * counterpart; these have one, so `window.clearTimeout(id)` cancels
     * exactly as `clearTimeout(id)` does.
     */
    private isPlatformTimerCall(call: ts.CallExpression): boolean {
        const kind =
            schedulerOf(this.context.checker, call.expression) ??
            cancelledSchedulerOf(this.context.checker, call.expression);
        return kind === "timeout" || kind === "interval";
    }

    /** @unjournaled Query-local memoization is cleared in finally, including declined probes. */
    private evaluation: Map<object | undefined, BrowserEvaluation> | undefined;

    private evaluateOnce<T>(
        node: ts.Expression,
        select: (cache: BrowserEvaluation) => Map<ts.Expression, T>,
        compute: () => T,
    ): T {
        const root = this.evaluation === undefined;
        this.evaluation ??= new Map();
        const frame = this.helperBodies.at(-1);
        let cache = this.evaluation.get(frame);
        if (!cache) {
            cache = { values: new Map(), browserOnly: new Map() };
            this.evaluation.set(frame, cache);
        }
        const entries = select(cache);
        try {
            if (entries.has(node)) return entries.get(node)!;
            const value = compute();
            entries.set(node, value);
            return value;
        } finally {
            if (root) this.evaluation = undefined;
        }
    }

    private isBrowserOnlyNode(expression: ts.Expression): boolean {
        return this.evaluateOnce(
            expression,
            (cache) => cache.browserOnly,
            () => this.isBrowserOnlyNodeUncached(expression),
        );
    }

    /** A member access that names, through the global object, a global only the language library declares. */
    private languageGlobalRead(node: ts.Expression): boolean {
        let current = node;
        while (ts.isCallExpression(current) || isMemberAccess(current)) {
            const member = namedMember(this.context.checker, current);
            // A key only the run time knows ends the walk.
            if (!ts.isCallExpression(current) && !member) return false;
            const owner = this.context.unwrap(current.expression);
            if (
                member &&
                ts.isIdentifier(owner) &&
                GLOBAL_OBJECT_NAMES.has(owner.text) &&
                this.context.libraryGlobal(current) !== undefined
            ) {
                const symbol = accessedPropertySymbol(
                    this.context.checker,
                    member.access,
                );
                return (
                    declaredIn(symbol, "default-lib") &&
                    !declaredIn(symbol, "dom")
                );
            }
            current = owner;
        }
        return false;
    }

    /** Whether a `?.` link of an optional chain has a receiver name bound to an absent value. */
    private stoppedByAbsentName(expression: ts.Expression): boolean {
        return optionalChainReceivers(expression).some((linked) => {
            const receiver = this.context.unwrap(linked);
            const bound = ts.isIdentifier(receiver)
                ? this.context.bindings.lookupOptional(receiver)
                : undefined;
            return bound !== undefined && isAbsentValue(bound);
        });
    }

    private browserValueOf(expression: ts.Expression): Value["browserValue"] {
        return this.evaluateOnce(
            expression,
            (cache) => cache.values,
            () => this.browserValueOfUncached(expression),
        );
    }

    private isBrowserOnlyNodeUncached(expression: ts.Expression): boolean {
        if (this.context.isNativeWorkerExpression(expression)) return false;
        const unwrapped = this.context.unwrap(expression);
        // `globalThis.Object` is the language's `Object` read through the
        // global object, which every realm has: not browser state.
        if (this.languageGlobalRead(unwrapped)) return false;
        if (hasDomLowering(this.context.checker, unwrapped)) return false;
        // A chain stopped by a name generation knows absent (an omitted
        // `signal?: AbortSignal`) is `undefined`, whatever library declares
        // the members it never reads.
        if (this.stoppedByAbsentName(unwrapped)) return false;
        // A node or element interface test of a native target is the
        // target's own answer (`compileDomInstanceOf`).
        if (
            isDomInstanceOf(this.context, unwrapped) &&
            !this.isBrowserOnlyNode(unwrapped.left)
        )
            return false;
        if (
            this.context.options.deferredCapabilities &&
            ts.isPropertyAccessExpression(unwrapped) &&
            deferredPropertyDescriptor(this.context.checker, unwrapped)
        )
            return false;
        if (hostAccessorValue(this.context, unwrapped)) return false;
        const calledMember = ts.isCallExpression(unwrapped)
            ? namedMember(this.context.checker, unwrapped.expression)
            : undefined;
        if (
            calledMember &&
            (calledMember.name === "toString" ||
                searchParamsMutators.has(calledMember.name)) &&
            this.browserValueOf(calledMember.expression)?.kind ===
                "search-params"
        )
            return false;
        if (this.context.isNativeUiValueExpression(unwrapped)) return false;
        if (browserDeploymentValue(this.context, unwrapped) !== undefined)
            return false;
        // Scene-created DOM is not a browser object in the native program: it
        // is the input syntax for the retained UI IR. Keep this deliberately
        // narrower than general DOM support. Host-page lookups and arbitrary
        // document calls continue down the browser-erasure path.
        // Helper calls returning retained UI were answered by
        // isNativeUiValueExpression above.
        if (ts.isCallExpression(unwrapped) && this.isNativeUiCall(unwrapped)) {
            return false;
        }
        if (isNativeBrowserFileExpression(this.context, unwrapped)) {
            return false;
        }
        // `import.meta.url` is the browser module's deployment URL. Native
        // asset sinks fold the reached `new URL(path, import.meta.url)`
        // helper before this erasure gate; every remaining use is browser
        // setup (for example, selecting decoder script base URLs) and has no
        // run-time representation in an AOT package with no network loader.
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.name.text === "url" &&
            ts.isMetaProperty(unwrapped.expression) &&
            unwrapped.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
            unwrapped.expression.name.text === "meta"
        ) {
            return true;
        }
        // Two browser-shaped values have direct platform counterparts. Keep
        // them out of the erasure flow so ordinary expression lowering owns
        // their native representation.
        if (this.isPlatformTimeCall(unwrapped)) {
            return false;
        }
        if (this.isPlatformPointerLockCall(unwrapped)) {
            return false;
        }
        // Durable storage is the third: Web Storage and IndexedDB hold
        // per-user data, which the PAL owns outright, so a read of it is a
        // platform value rather than browser state with nothing behind it.
        // Erasing it would turn every load into "no save" and every save
        // into a silent no-op.
        if (this.isStorageExpression(unwrapped)) {
            return false;
        }
        if (
            browserEnvironmentPropertyValue(this.context, unwrapped) ||
            browserEnvironmentValue(this.context, unwrapped)
        )
            return false;
        if (
            (isDocumentVisibilityRead(this.context, unwrapped) ||
                isDocumentFocusCall(this.context, unwrapped)) &&
            documentVisibilityAvailable(this.context)
        ) {
            return false;
        }
        if (
            ts.isCallExpression(unwrapped) &&
            this.isPlatformTimerCall(unwrapped)
        )
            return false;
        if (
            ts.isCallExpression(unwrapped) &&
            unwrapped.arguments.length === 0 &&
            calledMember?.name === "focus" &&
            this.context.isCanvasElement(calledMember.expression)
        ) {
            return false;
        }
        if (
            ts.isCallExpression(unwrapped) &&
            this.isBrowserOnlyLocalCall(unwrapped)
        ) {
            return true;
        }
        if (this.context.canvasSizeProperty(unwrapped)) {
            return false;
        }
        if (windowViewportDimension(this.context, unwrapped)) {
            return false;
        }
        if (this.browserRecordField(unwrapped)) return true;
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            ts.isIdentifier(unwrapped.expression) &&
            this.context.bindings.lookupOptional(unwrapped.expression)
                ?.recordProperties?.[unwrapped.name.text]
        ) {
            // A native record may retain a DOM-declared structural type at
            // the TypeScript site. Its lowered fields win over that source
            // declaration, including the UiClientRect projected by RmlUi.
            return false;
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            (unwrapped.name.text === "left" ||
                unwrapped.name.text === "top" ||
                unwrapped.name.text === "x" ||
                unwrapped.name.text === "y" ||
                unwrapped.name.text === "right" ||
                unwrapped.name.text === "bottom" ||
                unwrapped.name.text === "width" ||
                unwrapped.name.text === "height") &&
            this.browserValueOf(unwrapped.expression)?.kind === "dom-rect"
        ) {
            // Native has no CSS offset around its render surface; its size is
            // the live engine surface. The DOMRect coordinates
            // therefore have platform-backed numeric representations.
            return false;
        }
        if (ts.isIdentifier(unwrapped)) {
            const global = this.context.libraryGlobal(unwrapped) ?? "";
            if (
                [
                    "console",
                    "document",
                    "globalThis",
                    "performance",
                    "window",
                ].includes(global)
            ) {
                return true;
            }
            // Runtime web platform classes (`instanceof`, `new`) are native;
            // URL's statics (`URL.createObjectURL`) are the browser-file
            // bridge's, classified as any other browser read.
            if (
                NATIVE_PLATFORM_CLASSES.has(global) &&
                !(global === "URL" && this.isStaticMemberReceiver(unwrapped))
            )
                return false;
            const value = this.context.bindings.lookupOptional(unwrapped);
            const bound = value?.kind;
            // A FROZEN pure-2D particle binding has no native counterpart
            // and the corpus only reports it, so a read of one erases
            // exactly as a browser value does. A live one names the mapping
            // the generated registrar keeps, which scene code moves.
            return (
                bound === "browser" ||
                (bound === "node-particle-2d-binding" &&
                    !value?.nodeParticleLive) ||
                (bound === undefined && this.isBrowserDomValue(unwrapped))
            );
        }
        if (
            (ts.isPropertyAccessExpression(unwrapped) ||
                ts.isElementAccessExpression(unwrapped)) &&
            !this.isNativeDomBridge(unwrapped) &&
            this.isBrowserDomValue(unwrapped)
        ) {
            return true;
        }
        if (
            ts.isNewExpression(unwrapped) &&
            this.context.libraryGlobal(unwrapped.expression) ===
                "URLSearchParams"
        ) {
            return this.browserValueOf(unwrapped) !== undefined;
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) ||
            ts.isElementAccessExpression(unwrapped)
        ) {
            return this.browserReceiverTaint(unwrapped.expression, unwrapped);
        }
        if (ts.isBinaryExpression(unwrapped)) {
            const operands = [unwrapped.left, unwrapped.right];
            // An assignment to browser state stays browser state whatever
            // the deployment answers about it: a folded value is not a
            // place to write.
            return isAssignmentExpression(unwrapped)
                ? operands.some((operand) => this.isBrowserOnlyNode(operand))
                : this.browserOperandsTaint(operands, unwrapped);
        }
        if (ts.isPrefixUnaryExpression(unwrapped)) {
            return this.isBrowserOnlyNode(unwrapped.operand);
        }
        if (ts.isCallExpression(unwrapped)) {
            if (this.isBrowserOnlyNullableClassFactoryCall(unwrapped)) {
                return true;
            }
            if (
                calledMember &&
                this.browserReceiverTaint(calledMember.expression, unwrapped)
            ) {
                return true;
            }
            const browserArgument = unwrapped.arguments.some((argument) =>
                this.isBrowserOnlyNode(argument),
            );
            // `Number(x)` joins `isNaN` and `parseFloat` as a conversion
            // over a browser-derived value: it is how every physics scene
            // reads the step its capture is pinned at
            // (`Number(params.get("captureFrame"))`).
            if (
                ["isNaN", "Number"].includes(
                    this.context.libraryGlobal(unwrapped.expression) ?? "",
                ) ||
                // `Number.parseFloat` is the same function object as the
                // bare global, so which spelling a scene wrote cannot
                // decide whether the query value it reads stays browser
                // state.
                isParseFloatCallee(unwrapped.expression, this.context)
            ) {
                return browserArgument;
            }
            const libraryCall = libraryStaticMember(
                this.context.checker,
                unwrapped.expression,
            );
            if (
                libraryCall?.owner === "Number" &&
                libraryCall.name === "isFinite"
            ) {
                return browserArgument;
            }
            // Standard-library transforms cannot make a browser-only value
            // native. Keep the taint through Math calls so a diagnostic
            // transform erases with its browser source -- but only while
            // the browser value is UNRESOLVED. A physics scene reads the
            // step its capture is pinned at as `Math.round(frame)` over a
            // query the reference fixes, and tainting that would refuse a
            // value the query already answered rather than erasing
            // anything. The conversions above need no such test: each
            // folds in `evaluateBrowserValue`, so a resolved one never
            // reaches a consumer as a browser value in the first place.
            if (libraryCall?.owner === "Math") {
                return (
                    browserArgument &&
                    unwrapped.arguments.some(
                        (argument) =>
                            this.isBrowserOnlyNode(argument) &&
                            this.browserValueOf(argument) === undefined,
                    )
                );
            }
            // Last, because it is the only arm that reads a body rather
            // than a shape: a module helper whose whole body the query
            // answers is that answer, wherever the scene calls it.
            return this.evaluateBrowserHelperCall(unwrapped) !== undefined;
        }
        return false;
    }

    private isPrimaryCanvas2DContext(
        call: ts.CallExpression,
        evaluate = (expression: ts.Expression) =>
            this.browserValueOf(expression),
    ): boolean {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (callee?.name !== "getContext" || call.arguments.length !== 1)
            return false;
        const canvas = evaluate(callee.expression);
        const context = evaluate(argumentAt(call, 0));
        return (
            canvas?.kind === "object" &&
            !!canvas.primaryCanvas &&
            context?.kind === "string" &&
            context.value === "2d"
        );
    }

    private isNativeUiCall(call: ts.CallExpression): boolean {
        if (customEventDispatchTarget(this.context, call)) return true;
        if (
            this.context.isNativeHostUiLookup(call) ||
            this.isPrimaryCanvas2DContext(call)
        )
            return true;
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (!callee) return false;

        if (
            callee.name === "createElement" &&
            this.context.libraryGlobal(callee.expression) === "document"
        ) {
            return true;
        }

        if (this.isNativeDomBridge(callee.expression)) return true;

        const root = libraryStaticMember(
            this.context.checker,
            callee.expression,
        );
        return (
            (callee.name === "append" ||
                (callee.name === "appendChild" &&
                    call.arguments.length === 1 &&
                    this.isNativeDomBridge(argumentAt(call, 0)))) &&
            root?.owner === "document" &&
            (root.name === "body" || root.name === "head")
        );
    }

    /** Whether an expression is the object a member is read off (`URL.createObjectURL`). */
    private isStaticMemberReceiver(expression: ts.Expression): boolean {
        const outer = outermostWrapper(expression);
        const parent = outer.parent;
        return (
            (ts.isPropertyAccessExpression(parent) ||
                ts.isElementAccessExpression(parent)) &&
            parent.expression === outer
        );
    }

    /** Local calls whose result `isNativeDomBridge` is classifying. */
    private readonly nativeResultCallsInProgress =
        new EmissionSet<ts.CallExpression>();

    private isNativeDomBridge(expression: ts.Expression): boolean {
        const owner = (node: ts.Expression): Value | undefined => {
            const unwrapped = this.context.unwrap(node);
            if (
                ts.isCallExpression(unwrapped) &&
                this.context.isNativeHostUiLookup(unwrapped)
            ) {
                return { kind: "ui-element", cpp: "" };
            }
            if (
                (ts.isElementAccessExpression(unwrapped) ||
                    ts.isPropertyAccessExpression(unwrapped)) &&
                this.context.isNativeUiValueExpression(unwrapped)
            ) {
                return { kind: "ui-element", cpp: "" };
            }
            if (ts.isIdentifier(unwrapped)) {
                return this.context.bindings.lookupOptional(unwrapped);
            }
            // A runtime web platform object (`new URL(...)`) is native data.
            if (
                ts.isNewExpression(unwrapped) &&
                NATIVE_PLATFORM_CLASSES.has(
                    this.context.libraryGlobal(unwrapped.expression) ?? "",
                )
            )
                return { kind: "data", cpp: "" };
            // getComputedStyle(element) views the element's computed style.
            const computed = computedStyleElement(this.context, unwrapped);
            if (computed) return owner(computed);
            // Any yielded operand is the owner, any element of an array
            // literal (`[...list].find(...)`), and the source of
            // `Array.from(list)`: all must bridge one kind.
            const arrayFrom =
                ts.isCallExpression(unwrapped) &&
                unwrapped.arguments.length === 1 &&
                isLibraryStatic(
                    this.context.checker,
                    unwrapped.expression,
                    "Array",
                    "from",
                );
            const operands = isOperandSelection(unwrapped)
                ? valueOperands(unwrapped, this.context.unwrap)
                : arrayFrom
                  ? [...unwrapped.arguments]
                  : ts.isArrayLiteralExpression(unwrapped) &&
                      unwrapped.elements.length > 0
                    ? unwrapped.elements.map((element) =>
                          ts.isSpreadElement(element)
                              ? element.expression
                              : element,
                      )
                    : undefined;
            if (operands) {
                const owners = operands.map(owner);
                return owners.every((each) => each?.kind === owners[0]?.kind)
                    ? owners[0]
                    : undefined;
            }
            if (
                ts.isPropertyAccessExpression(unwrapped) &&
                unwrapped.expression.kind === ts.SyntaxKind.ThisKeyword
            ) {
                return this.context.resolveThisField(unwrapped.name.text);
            }
            if (
                ts.isPropertyAccessExpression(unwrapped) ||
                ts.isElementAccessExpression(unwrapped)
            ) {
                return (
                    this.browserRecordField(unwrapped) ??
                    owner(unwrapped.expression)
                );
            }
            // A call producing retained UI (a helper or createElement) owns
            // the members read and called on its result.
            if (
                ts.isCallExpression(unwrapped) &&
                this.context.isNativeUiValueExpression(unwrapped)
            ) {
                return { kind: "ui-element", cpp: "" };
            }
            const callee = ts.isCallExpression(unwrapped)
                ? namedMember(this.context.checker, unwrapped.expression)
                : undefined;
            if (callee) {
                return owner(callee.expression);
            }
            // A local function returning represented data (a record a Map
            // holds) owns the members read off its result. Its own browser
            // classification can reach this read again: that one bridges
            // nothing.
            if (
                ts.isCallExpression(unwrapped) &&
                ts.isIdentifier(this.context.unwrap(unwrapped.expression)) &&
                !this.nativeResultCallsInProgress.has(unwrapped)
            ) {
                this.nativeResultCallsInProgress.add(unwrapped);
                try {
                    if (
                        !this.isBrowserOnlyExpression(unwrapped) &&
                        this.context.dataTypes.fromTsType(
                            this.context.checker.getTypeAtLocation(unwrapped),
                            unwrapped,
                        ) !== undefined
                    )
                        return { kind: "data", cpp: "" };
                } finally {
                    this.nativeResultCallsInProgress.delete(unwrapped);
                }
            }
            return undefined;
        };
        const value = owner(expression);
        return value !== undefined && NATIVE_DOM_BRIDGE_KINDS.has(value.kind);
    }

    private isPlatformTimeCall(
        expression: ts.Expression,
    ): expression is ts.CallExpression {
        return (
            ts.isCallExpression(expression) &&
            expression.arguments.length === 0 &&
            isLibraryStatic(
                this.context.checker,
                expression.expression,
                "performance",
                "now",
            )
        );
    }

    /** Browser pointer-lock requests backed by SDL relative mouse mode. */
    private isPlatformPointerLockCall(
        expression: ts.Expression,
    ): expression is ts.CallExpression {
        const callee =
            ts.isCallExpression(expression) && expression.arguments.length === 0
                ? namedMember(this.context.checker, expression.expression)
                : undefined;
        if (!callee) {
            return false;
        }
        const receiver = callee.expression;
        const method = callee.name;
        return (
            (method === "requestPointerLock" &&
                this.isBrowserDomValue(receiver)) ||
            (method === "exitPointerLock" &&
                this.context.libraryGlobal(receiver) === "document")
        );
    }

    /**
     * Whether an expression over `operands` is browser state.
     *
     * An operand the deployment does not answer keeps the whole expression
     * browser state. Answered operands are constants with a native
     * spelling, so the expression around them stays browser state only
     * while it folds as a whole; once a native operand keeps it from
     * folding, the expression is native and the constants lower beside
     * that operand. A mixed `labTest || save === null` therefore neither
     * refuses at its use nor, bound to a name, erases the native half of a
     * later `live && bump()`, while a short-circuit the query decides
     * stays folded.
     */
    private browserOperandsTaint(
        operands: readonly ts.Expression[],
        whole: ts.Expression,
    ): boolean {
        let answered = false;
        for (const operand of operands) {
            if (!this.isBrowserOnlyNode(operand)) continue;
            if (this.browserValueOf(operand) === undefined) return true;
            answered = true;
        }
        return answered && this.browserValueOf(whole) !== undefined;
    }

    /**
     * Whether a member read or call on `receiver` is browser state: the
     * operand rule, narrowed to receivers the deployment answers with a
     * value that has a native spelling, whose members lower natively
     * unless the whole use folds. Members of an answered value without one
     * stay browser state.
     */
    private browserReceiverTaint(
        receiver: ts.Expression,
        whole: ts.Expression,
    ): boolean {
        if (!this.isBrowserOnlyNode(receiver)) return false;
        const answered = this.browserValueOf(receiver);
        return (
            !(answered && hasNativeSpelling(answered)) ||
            this.browserValueOf(whole) !== undefined
        );
    }

    public evaluateBrowserCondition(
        expression: ts.Expression,
    ): boolean | undefined {
        const value = this.browserValueOf(expression);
        const condition = this.browserTruthy(value);
        this.recordBrowserExpression(expression);
        return condition;
    }

    /**
     * The Window an operand of `===` names in a top-level browsing context,
     * which the native window always is: `window.parent !== window` folds.
     * Only identity reads it; the operand's value stays the global object.
     */
    private windowIdentity(
        expression: ts.Expression,
    ): Value["browserValue"] | undefined {
        return !this.context.options.workers?.namespace &&
            isTopLevelWindow(
                this.context.libraryGlobal(this.context.unwrap(expression)),
            )
            ? { kind: "object", window: true }
            : undefined;
    }

    private browserValueOfUncached(
        expression: ts.Expression,
    ): Value["browserValue"] | undefined {
        const unwrapped = this.context.unwrap(expression);
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            this.context.libraryGlobal(unwrapped.expression) === "console"
        )
            return { kind: "console-method" };
        const accessor = hostAccessorValue(this.context, unwrapped);
        if (accessor)
            return accessor.staticNumber === undefined
                ? undefined
                : { kind: "number", value: accessor.staticNumber };
        const deployed = browserDeploymentValue(this.context, unwrapped);
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.name.text === "url" &&
            ts.isMetaProperty(unwrapped.expression) &&
            unwrapped.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
            unwrapped.expression.name.text === "meta"
        )
            return { kind: "object", moduleUrl: true };
        if (deployed === null) return { kind: "null" };
        if (typeof deployed === "boolean")
            return { kind: "boolean", value: deployed };
        if (deployed !== undefined) return { kind: "string", value: deployed };
        if (this.isAbsentGlobalMember(unwrapped)) return { kind: "undefined" };
        if (ts.isTypeOfExpression(unwrapped)) {
            if (this.isAbsentGlobalMember(unwrapped.expression))
                return { kind: "string", value: "undefined" };
            const global = this.context.libraryGlobal(unwrapped.expression);
            const windowInterface = windowInterfaceTypeof(
                global,
                this.context.options.workers,
            );
            if (windowInterface)
                return { kind: "string", value: windowInterface };
            const intrinsic = declaredGlobalTypeof(
                this.context.checker,
                unwrapped.expression,
            );
            if (intrinsic) return { kind: "string", value: intrinsic };
            if (
                global &&
                [
                    "location",
                    "window",
                    "globalThis",
                    "document",
                    "localStorage",
                    "indexedDB",
                    "navigator",
                ].includes(global)
            ) {
                return { kind: "string", value: "object" };
            }
        }
        if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) {
            return { kind: "boolean", value: true };
        }
        if (unwrapped.kind === ts.SyntaxKind.FalseKeyword) {
            return { kind: "boolean", value: false };
        }
        if (unwrapped.kind === ts.SyntaxKind.NullKeyword) {
            return { kind: "null" };
        }
        if (ts.isStringLiteral(unwrapped)) {
            return {
                kind: "string",
                value: unwrapped.text,
            };
        }
        if (ts.isNumericLiteral(unwrapped)) {
            return {
                kind: "number",
                value: Number(unwrapped.text),
            };
        }
        if (ts.isIdentifier(unwrapped)) {
            // A helper body's own `const` first: it is the innermost
            // scope, and nothing below can see it.
            const local = this.helperBinding(unwrapped);
            if (local !== undefined) return local;
            const bound = this.context.bindings.lookupOptional(unwrapped);
            if (bound !== undefined) {
                if (bound.browserValue !== undefined) return bound.browserValue;
                if (bound.kind === "json-null")
                    return {
                        kind: absenceOfNull(bound),
                    };
                // Inlining can bind a module constant before a browser
                // helper evaluates it. Its native binding still carries
                // the same immutable value; mutable parameters do not.
                if (
                    !bound.parameterBinding &&
                    bound.staticNumber !== undefined
                ) {
                    return { kind: "number", value: bound.staticNumber };
                }
                if (
                    !bound.parameterBinding &&
                    bound.staticString !== undefined
                ) {
                    return { kind: "string", value: bound.staticString };
                }
                if (
                    !bound.parameterBinding &&
                    bound.staticBoolean !== undefined
                ) {
                    return { kind: "boolean", value: bound.staticBoolean };
                }
                return undefined;
            }
            // Not a name this scope binds. A module-level `const` is
            // generation-known and answers here too: a physics scene reads
            // the step its capture is pinned at as
            // `Math.round(seconds * PHYSICS_FPS)`, where the seconds come
            // from the query the reference fixes and the rate is one of
            // these, so refusing the constant refuses a product the query
            // has already answered. So does another function's `const`
            // (a `?debug` flag a scene builder reads, deciding a write the
            // entry asks about): what this evaluator folds is the
            // deployment's, the same on every call, and the answer is kept
            // per node for every scope.
            //
            // Only a `const`. A mutable binding has an initializer too, and
            // folding a read of it to that initializer would answer with a
            // value the program has already reassigned. Only what THIS
            // evaluator folds comes back -- a constant naming a handle or a
            // factory call still answers nothing.
            const module = this.context.constantInitializer(unwrapped);
            const resolved =
                module === undefined || module === unwrapped
                    ? constInitializer(this.context, unwrapped)
                    : module;
            return resolved === undefined || resolved === unwrapped
                ? undefined
                : this.browserValueOf(resolved);
        }
        const field = this.browserRecordField(unwrapped);
        if (field) return field.browserValue;
        // `new URL(path, import.meta.url).href`: the module-relative URL as
        // the package resolves it.
        const constructed = ts.isPropertyAccessExpression(unwrapped)
            ? this.context.unwrap(unwrapped.expression)
            : undefined;
        if (
            constructed &&
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.name.text === "href" &&
            ts.isNewExpression(constructed) &&
            this.context.libraryGlobal(constructed.expression) === "URL" &&
            constructed.arguments?.length === 2
        ) {
            const path = this.browserValueOf(argumentAt(constructed, 0));
            const base = this.browserValueOf(argumentAt(constructed, 1));
            const url =
                path?.kind === "string" &&
                base?.kind === "object" &&
                base.moduleUrl
                    ? moduleRelativeUrl(path.value)
                    : undefined;
            return url === undefined
                ? undefined
                : { kind: "string", value: url };
        }
        if (
            ts.isNewExpression(unwrapped) &&
            this.context.libraryGlobal(unwrapped.expression) ===
                "URLSearchParams"
        ) {
            if (this.context.options.runtimeSearchParams) return undefined;
            const argument = unwrapped.arguments?.[0];
            const over = argument ? this.browserValueOf(argument) : undefined;
            if (argument && over?.kind !== "string") return undefined;
            return {
                kind: "search-params",
                search: over?.kind === "string" ? over.value : "",
            };
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.name.text === "search" &&
            this.context.libraryGlobal(unwrapped.expression) === "location"
        ) {
            if (this.context.options.runtimeLocationSearch) return undefined;
            return {
                kind: "string",
                value: this.context.referenceSearch(),
            };
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            namedMember(this.context.checker, unwrapped.expression)?.name ===
                "style" &&
            this.isBrowserDomValue(unwrapped)
        ) {
            // CSS state has no native object. Treat a read as absent so a
            // HUD's own idempotence guard (style.display === "flex") folds
            // away while its DOM writes erase through the ordinary path.
            return { kind: "null" };
        }
        if (
            ts.isPropertyAccessExpression(unwrapped) &&
            unwrapped.name.text === "tabIndex" &&
            this.context.isCanvasElement(unwrapped.expression) &&
            this.isBrowserDomValue(unwrapped.expression)
        ) {
            // Native keyboard events target the SDL surface directly. Treat
            // that surface as the focusable canvas the entry page establishes.
            return { kind: "number", value: 0 };
        }
        if (ts.isPrefixUnaryExpression(unwrapped)) {
            const operand = this.browserValueOf(unwrapped.operand);
            if (
                (unwrapped.operator === ts.SyntaxKind.PlusToken ||
                    unwrapped.operator === ts.SyntaxKind.MinusToken) &&
                operand?.kind === "number"
            ) {
                return {
                    kind: "number",
                    value:
                        unwrapped.operator === ts.SyntaxKind.MinusToken
                            ? -operand.value
                            : operand.value,
                };
            }
            if (unwrapped.operator !== ts.SyntaxKind.ExclamationToken) {
                return undefined;
            }
            const truthy = this.browserTruthy(operand);
            return truthy === undefined
                ? undefined
                : { kind: "boolean", value: !truthy };
        }
        if (ts.isBinaryExpression(unwrapped)) {
            const left = this.browserValueOf(unwrapped.left);
            if (
                unwrapped.operatorToken.kind ===
                ts.SyntaxKind.AmpersandAmpersandToken
            ) {
                const truthy = this.browserTruthy(left);
                if (truthy === false) {
                    // JavaScript's value-selecting `&&` returns its left
                    // operand unchanged when that operand is falsy.
                    return left;
                }
                return truthy
                    ? this.browserValueOf(unwrapped.right)
                    : undefined;
            }
            if (unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
                const truthy = this.browserTruthy(left);
                if (truthy === true) {
                    return left;
                }
                return truthy === false
                    ? this.browserValueOf(unwrapped.right)
                    : undefined;
            }
            if (
                unwrapped.operatorToken.kind ===
                ts.SyntaxKind.QuestionQuestionToken
            ) {
                // `??` selects on NULLISHNESS, not truthiness: `"" ?? x` is
                // the empty string and `0 ?? x` is zero, where `||` would
                // take the right operand for both, so the test is the
                // nullish kinds rather than `browserTruthy`. An unfoldable
                // left stays unfoldable.
                if (left === undefined) {
                    return undefined;
                }
                return isNullishBrowserValue(left)
                    ? this.browserValueOf(unwrapped.right)
                    : left;
            }
            const numeric = new EmissionMap<
                ts.SyntaxKind,
                (a: number, b: number) => number
            >([
                [ts.SyntaxKind.PlusToken, (a, b) => a + b],
                [ts.SyntaxKind.MinusToken, (a, b) => a - b],
                [ts.SyntaxKind.AsteriskToken, (a, b) => a * b],
                [ts.SyntaxKind.SlashToken, (a, b) => a / b],
                [ts.SyntaxKind.PercentToken, (a, b) => a % b],
            ]).get(unwrapped.operatorToken.kind);
            if (numeric) {
                const right = this.browserValueOf(unwrapped.right);
                if (left?.kind !== "number" || right?.kind !== "number") {
                    return undefined;
                }
                return {
                    kind: "number",
                    value: numeric(left.value, right.value),
                };
            }
            const equality = equalityOperator(unwrapped.operatorToken.kind);
            if (equality?.loose) {
                const right = this.browserValueOf(unwrapped.right);
                if (
                    !left ||
                    !right ||
                    (!isNullishBrowserValue(left) &&
                        !isNullishBrowserValue(right))
                )
                    return undefined;
                const equal =
                    isNullishBrowserValue(left) && isNullishBrowserValue(right);
                return {
                    kind: "boolean",
                    value: equality.negated ? !equal : equal,
                };
            }
            // A browser-derived value compared against a literal is how the
            // corpus reads an opt-out switch: `params.get("noise") !== "off"`
            // is `null !== "off"` once the query string is known empty. Only
            // the strict forms fold here: loose equality coerces, and only its
            // nullish case folds, above.
            if (equality && !equality.loose) {
                const equal = strictlyEqualBrowserValues(
                    this.windowIdentity(unwrapped.left) ?? left,
                    this.windowIdentity(unwrapped.right) ??
                        this.browserValueOf(unwrapped.right),
                );
                if (equal === undefined) return undefined;
                return {
                    kind: "boolean",
                    value: equality.negated ? !equal : equal,
                };
            }
            // `seekTimeParam > 0` -- how the corpus separates a query that
            // names a pose from one that only asks to freeze. Both sides
            // are numbers by the time the query has folded, so the
            // comparison is the ordinary numeric one.
            const relational = relationalOperator(unwrapped.operatorToken.kind);
            if (relational) {
                const right = this.browserValueOf(unwrapped.right);
                if (left?.kind !== "number" || right?.kind !== "number") {
                    return undefined;
                }
                return {
                    kind: "boolean",
                    value: relational(left.value, right.value),
                };
            }
            return undefined;
        }
        if (ts.isCallExpression(unwrapped)) {
            if (this.isBrowserOnlyNullableClassFactoryCall(unwrapped)) {
                // A native build has no instance of a DOM-only class. Model
                // the erased nullable factory as its absent branch so guards
                // over the result remain deterministic.
                return { kind: "null" };
            }
            const callee = namedMember(
                this.context.checker,
                unwrapped.expression,
            );
            if (callee) {
                const elementId = documentLookupCallId(
                    this.context,
                    unwrapped,
                    (argument) => {
                        const text = this.browserValueOf(argument);
                        return text?.kind === "string" ? text.value : undefined;
                    },
                );
                if (
                    (elementId !== undefined &&
                        primaryCanvasIds(this.context).has(elementId)) ||
                    isImplicitPrimaryCanvasLookup(this.context, unwrapped)
                ) {
                    // The generated native executable is launched with the
                    // canvas its scene entry point expects. The browser page's
                    // auto-run guard therefore selects the same branch in the
                    // native reference environment; keep it as an object so
                    // truthiness folds without pretending it equals `true`.
                    return { kind: "object", primaryCanvas: true };
                }
                // The receiver is evaluated rather than looked up, because
                // the corpus writes the query read both ways: bound to a
                // local first, and read straight off the constructor.
                const owner = this.browserValueOf(callee.expression);
                const method = callee.name;
                if (
                    method === "getBoundingClientRect" &&
                    unwrapped.arguments.length === 0 &&
                    this.isBrowserDomValue(callee.expression)
                ) {
                    // The primary canvas starts at the client origin. Its
                    // CSS extent is independent of its backing resolution.
                    return { kind: "dom-rect" };
                }
                // A pure string query over a browser string, or over the
                // module URL, which natively is the package's public root.
                const text =
                    owner?.kind === "string"
                        ? owner.value
                        : owner?.kind === "object" && owner.moduleUrl === true
                          ? nativeModuleUrl
                          : undefined;
                if (
                    text !== undefined &&
                    (method === "includes" ||
                        method === "startsWith" ||
                        method === "endsWith") &&
                    unwrapped.arguments.length === 1
                ) {
                    const query = this.browserValueOf(argumentAt(unwrapped, 0));
                    return query?.kind === "string"
                        ? { kind: "boolean", value: text[method](query.value) }
                        : undefined;
                }
                if (
                    owner?.kind === "search-params" &&
                    (method === "get" || method === "has")
                ) {
                    // The pin's own parser answers the pin's own query, so
                    // the read folds to exactly what the reference page
                    // sees. A scene captured bare has an empty query and
                    // every parameter reads as absent, as before.
                    const argument = unwrapped.arguments[0];
                    const key = argument
                        ? this.browserValueOf(argument)
                        : undefined;
                    if (key?.kind !== "string") return undefined;
                    const parameters = new URLSearchParams(owner.search);
                    if (method === "has") {
                        const valueArgument = unwrapped.arguments[1];
                        const value = valueArgument
                            ? this.browserValueOf(valueArgument)
                            : undefined;
                        if (valueArgument && value?.kind !== "string")
                            return undefined;
                        return {
                            kind: "boolean",
                            value:
                                value?.kind === "string"
                                    ? parameters.has(key.value, value.value)
                                    : parameters.has(key.value),
                        };
                    }
                    const found = parameters.get(key.value);
                    return found === null
                        ? { kind: "null" }
                        : { kind: "string", value: found };
                }
            }
            if (
                isParseFloatCallee(unwrapped.expression, this.context) &&
                unwrapped.arguments.length === 1
            ) {
                // A browser string folds; any other argument is ordinary
                // program data the runtime path converts, never an empty
                // string (an unknown value folded to NaN).
                const argument = this.browserValueOf(argumentAt(unwrapped, 0));
                if (argument?.kind !== "string") return undefined;
                return {
                    kind: "number",
                    value: Number.parseFloat(argument.value),
                };
            }
            if (
                this.context.libraryGlobal(unwrapped.expression) === "Number" &&
                unwrapped.arguments.length === 1
            ) {
                const argument = this.browserValueOf(argumentAt(unwrapped, 0));
                // Only the kinds JavaScript converts to a NUMBER fold; an
                // opaque browser object or the search-params record does
                // not, and is listed by what it IS rather than by what it
                // is not so a kind added later does not silently join.
                if (
                    argument === undefined ||
                    !["boolean", "null", "number", "string"].includes(
                        argument.kind,
                    )
                ) {
                    return undefined;
                }
                // The conversion is the language's own, not a table
                // restated here: `Number(null)` is 0, `Number("")` is 0
                // and `Number("abc")` is NaN, which is exactly what the
                // `Number.isFinite` guard beside it then reads.
                return {
                    kind: "number",
                    value: Number(
                        argument.kind === "null"
                            ? null
                            : (argument as { value: unknown }).value,
                    ),
                };
            }
            if (this.context.libraryGlobal(unwrapped.expression) === "isNaN") {
                const argument = this.browserValueOf(argumentAt(unwrapped, 0));
                return argument?.kind === "number"
                    ? {
                          kind: "boolean",
                          value: Number.isNaN(argument.value),
                      }
                    : undefined;
            }
            if (
                isLibraryStatic(
                    this.context.checker,
                    unwrapped.expression,
                    "Number",
                    "isFinite",
                )
            ) {
                const argument = this.browserValueOf(argumentAt(unwrapped, 0));
                return argument?.kind === "number"
                    ? {
                          kind: "boolean",
                          value: Number.isFinite(argument.value),
                      }
                    : undefined;
            }
            // `Math.round(frame)` -- how the capture-pose family turns the
            // query's text into the frame index it names. The neighbouring
            // taint rule in `isBrowserOnlyExpression` already documents
            // this call as one whose argument the query answers; folding
            // it here is what lets the helper around it answer too.
            const math = mathMemberCall(
                unwrapped,
                (expression) => this.context.libraryGlobal(expression),
                (node) => namedMember(this.context.checker, node),
            );
            if (math) {
                // The fold every reader shares, so this rule and the taint
                // rule above -- which treats every Math call over a resolved
                // value alike -- cannot disagree about which ones resolve.
                const values = unwrapped.arguments.map((argument) => {
                    const value = this.browserValueOf(argument);
                    return value?.kind === "number" ? value.value : undefined;
                });
                const folded = values.every(
                    (value): value is number => value !== undefined,
                )
                    ? foldMathCall(math.name, values)
                    : undefined;
                return folded === undefined
                    ? undefined
                    : { kind: "number", value: folded };
            }
            const helper = this.evaluateBrowserHelperCall(unwrapped);
            if (helper !== undefined) return helper;
        }
        // A conditional selects between two values the same way `&&` and
        // `||` above do, and the family that reads a capture pose ends on
        // one (`Number.isFinite(frame) && frame >= 0 ? frame : null`).
        // Only the SELECTED arm is evaluated, so an unfoldable arm the
        // query does not reach costs nothing.
        if (ts.isConditionalExpression(unwrapped)) {
            const taken = this.browserTruthy(
                this.browserValueOf(unwrapped.condition),
            );
            return taken === undefined
                ? undefined
                : this.browserValueOf(
                      taken ? unwrapped.whenTrue : unwrapped.whenFalse,
                  );
        }
        return undefined;
    }

    /**
     * A member the program itself gives the global object: one read off
     * `globalThis`, `window` or `self` (or a `const` view of them) that no
     * library declares on the global. An application realm stores it.
     */
    public isGlobalObjectExtension(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        if (
            !ts.isPropertyAccessExpression(unwrapped) ||
            ABSENT_GLOBAL_MEMBERS.has(unwrapped.name.text) ||
            !this.isGlobalObject(unwrapped.expression)
        )
            return false;
        const { member, global } = this.globalNamed(unwrapped.name.text);
        return (
            !declaredInDomLibrary(member) &&
            !declaredInDomLibrary(global) &&
            !declaredIn(global, "default-lib")
        );
    }

    /** What the libraries and the program declare as `name` on the global object: a `Window` member and a global value. */
    private globalNamed(name: string): {
        member: ts.Symbol | undefined;
        global: ts.Symbol | undefined;
    } {
        const checker = this.context.checker;
        const window = libraryInterfaceType(checker, "Window");
        return {
            member: window && checker.getPropertyOfType(window, name),
            global: checker.resolveName(
                name,
                undefined,
                ts.SymbolFlags.Value,
                false,
            ),
        };
    }

    /** A read of an {@link ABSENT_GLOBAL_MEMBERS} member off the global object. */
    public isAbsentGlobalMember(expression: ts.Expression): boolean {
        const unwrapped = this.context.unwrap(expression);
        return (
            ts.isPropertyAccessExpression(unwrapped) &&
            this.isGlobalObject(unwrapped.expression) &&
            (ABSENT_GLOBAL_MEMBERS.has(unwrapped.name.text) ||
                this.isUninstalledProgramGlobal(unwrapped))
        );
    }

    /**
     * A member of the global object no library declares: only the program's
     * own types name it (`(globalThis as { bridge?: Bridge }).bridge`), or
     * nothing does and an index signature reads it
     * (`(window as unknown as Record<string, unknown>).hook`). A host page
     * or shell installs it, and none does natively, so it is absent unless
     * the program writes it onto the global object itself.
     */
    private isUninstalledProgramGlobal(
        access: ts.PropertyAccessExpression,
    ): boolean {
        const { member, global } = this.globalNamed(access.name.text);
        if (
            ![
                accessedPropertySymbol(this.context.checker, access),
                member,
                global,
            ].every((symbol) =>
                (symbol?.declarations ?? []).every(
                    (declaration) =>
                        declarationOrigin(declaration) === "program",
                ),
            )
        )
            return false;
        const written = this.programGlobalWrites();
        return !written.has(access.name.text) && !written.has(ANY_KEY);
    }

    /** @unjournaled A fact of the parsed program, kept across replays. */
    private globalWrites: ReadonlySet<string> | undefined;

    /**
     * The global object's members some program definition sets, by name;
     * {@link ANY_KEY} for a key only the run time knows, a whole-object
     * definition (`Object.assign(window, ...)`) or a prototype change.
     */
    private programGlobalWrites(): ReadonlySet<string> {
        if (this.globalWrites) return this.globalWrites;
        // Every write first, through every flow: deciding a branch below may
        // itself ask which members the program writes, and then reads this
        // superset.
        this.globalWrites = new Set(
            this.globalWriteSites(this.lazyGlobalObjectFlows(() => true)).map(
                ({ name }) => name,
            ),
        );
        // Out of any helper's frame: a condition is decided for every call.
        const frames = this.helperBodies.splice(0);
        try {
            const runs = (node: ts.Node): boolean =>
                !this.inRuledOutBranch(node);
            this.globalWrites = new Set(
                this.globalWriteSites(this.lazyGlobalObjectFlows(runs))
                    .filter(({ node }) => runs(node))
                    .map(({ name }) => name),
            );
        } finally {
            this.helperBodies.push(...frames);
        }
        return this.globalWrites;
    }

    /** @unjournaled A fact of the checked program, kept across replays. */
    private globalObjectTypes: readonly ts.Type[] | undefined;

    /** The types the global object is declared with: `Window` and `typeof globalThis`. */
    private globalTypes(): readonly ts.Type[] {
        if (this.globalObjectTypes) return this.globalObjectTypes;
        const checker = this.context.checker;
        const window = libraryInterfaceType(checker, "Window");
        const global = checker.resolveName(
            "globalThis",
            undefined,
            ts.SymbolFlags.Value,
            false,
        );
        return (this.globalObjectTypes = [
            ...(window ? [window] : []),
            ...(global ? [checker.getTypeOfSymbol(global)] : []),
        ]);
    }

    /** @unjournaled A fact of the checked program, kept across replays. */
    private globalObjectBases: ReadonlySet<ts.Type> | undefined;

    /** The types the global object's types inherit from, themselves included (`inheritsFrom`). */
    private globalBases(): ReadonlySet<ts.Type> {
        if (this.globalObjectBases) return this.globalObjectBases;
        const bases = new Set<ts.Type>();
        for (const global of this.globalTypes())
            inheritsFrom(global, (base) => {
                bases.add(base);
                return false;
            });
        return (this.globalObjectBases = bases);
    }

    /**
     * How a value of type `type` may be the global object: `closed` where a
     * member is a type the global object's types are assignable to
     * (`Window`, `EventTarget`), `open` where one admits every object
     * (`unknown`, `any`, `object`, `{}`, `Object`, an index signature of
     * `unknown` or `any`, a type parameter its constraint leaves open).
     */
    private globalAdmission(type: ts.Type): {
        closed: boolean;
        open: boolean;
    } {
        const checker = this.context.checker;
        const globals = this.globalTypes();
        const admission = { closed: false, open: false };
        for (const member of unionMembers(type)) {
            if ((member.flags & ts.TypeFlags.TypeParameter) !== 0) {
                const constraint = checker.getBaseConstraintOfType(member);
                const bound =
                    constraint && constraint !== member
                        ? this.globalAdmission(constraint)
                        : { closed: false, open: true };
                admission.closed ||= bound.closed;
                admission.open ||= bound.open;
            } else if (
                openHolder(member) ||
                isEmptyObjectType(checker, member) ||
                libraryName(member) === "Object" ||
                checker
                    .getIndexInfosOfType(member)
                    .some(
                        (info) =>
                            (info.type.flags &
                                (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
                            0,
                    )
            )
                admission.open = true;
            else if (
                globals.some((global) =>
                    checker.isTypeAssignableTo(global, member),
                )
            )
                admission.closed = true;
        }
        return admission;
    }

    /** @unjournaled A fact of the checked program, kept across replays. */
    private givenValues:
        | readonly { readonly value: ts.Expression; readonly type: ts.Type }[]
        | undefined;

    /**
     * Each value given where a type is declared for it, and each assertion
     * whose value is not only read a member of, with the type it is given
     * as (`programObservations`).
     */
    private givenObjectValues(): readonly {
        readonly value: ts.Expression;
        readonly type: ts.Type;
    }[] {
        if (this.givenValues) return this.givenValues;
        const { program, checker } = this.context;
        const observed = programObservations(program);
        const given: { value: ts.Expression; type: ts.Type }[] = [];
        for (const value of observed.handed) {
            const type = checker.getContextualType(value);
            if (type) given.push({ value, type });
        }
        for (const assertion of observed.typeAssertions) {
            // A `const` view of the global object is it under the name its
            // uses are given by (`isGlobalObject`).
            const top = outermostWrapper(assertion);
            const parent = top.parent;
            if (
                top === assertion &&
                !(isMemberAccess(parent) && parent.expression === top) &&
                !(
                    this.isGlobalObject(top, settledOperand) &&
                    isConstDeclaration(parent) &&
                    parent.initializer === top
                )
            )
                given.push({
                    value: assertion,
                    type: checker.getTypeAtLocation(assertion),
                });
        }
        return (this.givenValues = given);
    }

    /** @unjournaled Facts of the checked program, kept across replays. */
    private readonly givenOperands = new Map<ts.Expression, GivenOperand>();

    /** A given value's {@link GivenOperand}: each round of a flow reads it. */
    private givenOperand(value: ts.Expression): GivenOperand {
        let given = this.givenOperands.get(value);
        if (!given) {
            given = { operand: settledOperand(value) };
            this.givenOperands.set(value, given);
        }
        return given;
    }

    /** {@link globalObjectFlows} of the values given where `runs`, computed when first asked. */
    private lazyGlobalObjectFlows(
        runs: (node: ts.Node) => boolean,
    ): () => GlobalObjectFlows {
        let flows: GlobalObjectFlows | undefined;
        return () => (flows ??= this.globalObjectFlows(runs));
    }

    /**
     * Where values that may be the global object go, of the values given
     * (`givenObjectValues`) where `runs`. Such a value is the global
     * object, or one of a carrier type: a type the global object is declared
     * with (`Window` and its bases, `EventTarget` among them), or one such a
     * value is given as (`install(window as unknown as Host)`). It escapes
     * where it is given as an open type. Until one does, an object of an
     * open type is never the global object: it holds only what the program
     * gives it.
     */
    private globalObjectFlows(
        runs: (node: ts.Node) => boolean,
    ): GlobalObjectFlows {
        const checker = this.context.checker;
        const given = this.givenObjectValues().filter(({ value }) =>
            runs(value),
        );
        const carriers = new Set<ts.Type>();
        const bindings = new Set<ts.Symbol>();
        const bears = (value: ts.Expression): boolean => {
            const facts = this.givenOperand(value);
            facts.global ??= this.isGlobalObject(facts.operand, settledOperand);
            if (facts.global || this.boundVariable(facts.operand, bindings))
                return true;
            facts.type ??= checker.getTypeAtLocation(facts.operand);
            return this.carries(facts.type, carriers);
        };
        let escapes = false;
        // A carrier or a binding makes the values of its type or the reads
        // of its variable bear the global object in turn: collect until no
        // value adds one. A value bears it for good once it does (carriers
        // and bindings only grow), and adds all it adds then.
        let pending = given;
        for (let added = true; added && !escapes;) {
            added = false;
            const waiting: typeof given = [];
            for (const entry of pending) {
                const { value, type } = entry;
                if (!bears(value)) {
                    waiting.push(entry);
                    continue;
                }
                const facts = this.givenOperand(value);
                facts.given ??= { variable: this.givenVariable(value) };
                const variable = facts.given.variable;
                if (variable) {
                    if (!bindings.has(variable)) {
                        bindings.add(variable);
                        added = true;
                    }
                    continue;
                }
                if (this.globalAdmission(type).open) {
                    escapes = true;
                    break;
                }
                // Only an object type holds it: no value has type `never`.
                for (const member of unionMembers(type))
                    if (
                        (member.flags &
                            (ts.TypeFlags.Object |
                                ts.TypeFlags.Intersection)) !==
                            0 &&
                        !carriers.has(member)
                    ) {
                        carriers.add(member);
                        added = true;
                    }
            }
            pending = waiting;
        }
        return { escapes, carriers, bindings };
    }

    /**
     * The variable a value is given to: the identifier a declaration binds
     * with it, or an assignment's `=` writes it to.
     */
    private givenVariable(value: ts.Expression): ts.Symbol | undefined {
        const outer = outermostWrapper(value);
        const parent = outer.parent;
        const name =
            ts.isVariableDeclaration(parent) && parent.initializer === outer
                ? parent.name
                : ts.isBinaryExpression(parent) &&
                    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    parent.right === outer
                  ? settledOperand(parent.left)
                  : undefined;
        return name && ts.isIdentifier(name)
            ? this.context.symbols.valueSymbol(name)
            : undefined;
    }

    /** Whether `value` reads one of `bindings`. */
    private boundVariable(
        value: ts.Expression,
        bindings: ReadonlySet<ts.Symbol>,
    ): boolean {
        const read = this.context.unwrap(value);
        if (bindings.size === 0 || !ts.isIdentifier(read)) return false;
        const symbol = this.context.symbols.valueSymbol(read);
        return symbol !== undefined && bindings.has(symbol);
    }

    /**
     * Whether a member of `type` is a type the global object is declared
     * with (`Window` and its bases) or one of `carriers`, or intersects one.
     */
    private carries(type: ts.Type, carriers: ReadonlySet<ts.Type>): boolean {
        const carrier = (part: ts.Type): boolean =>
            carriers.has(part) || this.globalBases().has(part);
        return unionMembers(type).some(
            (member) =>
                carrier(member) ||
                (member.isIntersection() && member.types.some(carrier)),
        );
    }

    /** Whether an object of static type `type` may be the global object. */
    private mayBeGlobalObject(
        type: ts.Type,
        flows: () => GlobalObjectFlows,
    ): boolean {
        const admission = this.globalAdmission(type);
        if (admission.closed) return true;
        const { escapes, carriers } = flows();
        return (admission.open && escapes) || this.carries(type, carriers);
    }

    /**
     * The global object members a definition through `object` may give it:
     * `named`, else each name the key can be (`writtenHolders`), else
     * {@link ANY_KEY}; none where no object it can reach is the global
     * object. A fresh literal is not.
     */
    private globalMembersDefined(
        object: ts.Expression,
        named: string | undefined,
        key: ts.Expression | undefined,
        flows: () => GlobalObjectFlows,
    ): readonly string[] {
        const { program, checker } = this.context;
        const unwrapped = this.context.unwrap(object);
        if (
            ts.isObjectLiteralExpression(unwrapped) ||
            ts.isArrayLiteralExpression(unwrapped) ||
            ts.isNewExpression(unwrapped) ||
            ts.isFunctionLike(unwrapped) ||
            constObjectLiteral(checker, unwrapped)
        )
            return [];
        const global =
            this.isGlobalObject(object) ||
            this.boundVariable(object, flows().bindings);
        return (
            writtenHolders(program, checker, object, key) ?? [
                { type: checker.getTypeAtLocation(object) },
            ]
        )
            .filter(({ type }) => global || this.mayBeGlobalObject(type, flows))
            .map(({ property }) =>
                // A prototype write gives the object every member.
                named === "__proto__"
                    ? ANY_KEY
                    : (named ?? property ?? ANY_KEY),
            );
    }

    /**
     * Each program definition that may give the global object a member, by
     * the member's name (`programObservations`): member writes other than
     * deletions, which remove one, the reflective definitions, and prototype
     * changes. A numeric key names none: no program global is an index.
     */
    private globalWriteSites(
        flows: () => GlobalObjectFlows,
    ): { name: string; node: ts.Node }[] {
        const { program, checker } = this.context;
        const observed = programObservations(program);
        const sites: { name: string; node: ts.Node }[] = [];
        const visit = (
            definition: MemberDefinition,
            named: string | undefined,
        ): void => {
            const object =
                definition.via === "write"
                    ? definition.kind === "delete"
                        ? undefined
                        : definition.node.expression
                    : definition.via === "reflect"
                      ? definition.node.arguments[0]
                      : undefined;
            if (!object || ts.isSpreadElement(object)) return;
            const key =
                named !== undefined
                    ? undefined
                    : definition.via === "write"
                      ? definition.key
                      : definition.via === "reflect" &&
                          definition.method !== "assign"
                        ? definition.node.arguments[1]
                        : undefined;
            if (key && holdsOnly(checker.getTypeAtLocation(key), ["number"]))
                return;
            for (const name of this.globalMembersDefined(
                object,
                named,
                key,
                flows,
            ))
                sites.push({ name, node: definition.node });
        };
        for (const [name, definitions] of observed.definitions)
            for (const definition of definitions) visit(definition, name);
        for (const definition of observed.keyedDefinitions)
            visit(definition, undefined);
        for (const call of observed.prototypeSetters) {
            const object = call.arguments[0];
            if (
                object &&
                !ts.isSpreadElement(object) &&
                this.globalMembersDefined(object, ANY_KEY, undefined, flows)
                    .length > 0
            )
                sites.push({ name: ANY_KEY, node: call });
        }
        return sites;
    }

    /**
     * Whether `node` sits in an if-branch the browser state rules out at
     * generation (`if (params.has("debug")) window.cc = ...`): it never runs
     * natively. Only the conditions around a site are decided.
     */
    private inRuledOutBranch(node: ts.Node): boolean {
        for (
            let child: ts.Node = node, parent = node.parent;
            parent !== undefined;
            child = parent, parent = parent.parent
        ) {
            if (!ts.isIfStatement(parent) || child === parent.expression)
                continue;
            const taken = this.browserTruthy(
                this.browserValueOf(parent.expression),
            );
            if (
                (taken === false && child === parent.thenStatement) ||
                (taken === true && child === parent.elseStatement)
            )
                return true;
        }
        return false;
    }

    /**
     * The global object: the library's `window`, `self` or `globalThis`,
     * seen through type assertions and `const` aliases, which is how a
     * program types a member the library does not declare
     * (`const w = window as unknown as PickerWindow`). `unwrap` sees
     * through the wrappers, the evaluator's own unless a scan asks for one
     * that records nothing.
     */
    private isGlobalObject(
        expression: ts.Expression,
        unwrap: (expression: ts.Expression) => ts.Expression = this.context
            .unwrap,
    ): boolean {
        const unwrapped = unwrap(expression);
        const global = this.context.libraryGlobal(unwrapped);
        if (global !== undefined) return GLOBAL_OBJECT_NAMES.has(global);
        if (!ts.isIdentifier(unwrapped)) return false;
        const initializer = constInitializer(
            { checker: this.context.checker, unwrap },
            unwrapped,
        );
        return (
            initializer !== undefined &&
            this.isGlobalObject(initializer, unwrap)
        );
    }

    private browserTruthy(
        value: Value["browserValue"] | undefined,
    ): boolean | undefined {
        if (!value) {
            return undefined;
        }
        switch (value.kind) {
            case "boolean":
                return value.value;
            case "null":
            case "undefined":
                return false;
            case "number":
                return value.value !== 0 && !Number.isNaN(value.value);
            case "object":
            case "dom-rect":
            case "search-params":
                return true;
            case "string":
                return value.value.length > 0;
        }
    }

    /**
     * A module-level helper whose body is a read of
     * the query the reference pose fixes -- the corpus's
     * `readCaptureFrame()` / `readCaptureAfterFrames()` / `readSeekTime()`
     * family, which thirteen pinned scenes define and call exactly once.
     *
     * The body is EVALUATED rather than lowered because the query already
     * answers it: the same three steps that fold when a scene writes them
     * inline (`new URLSearchParams(location.search)`, `params.get(...)`,
     * and a guard over the result) do not stop folding because the scene
     * put a name around them. Without this the call lowers to a native
     * function whose body IS the folded constant while the call site
     * stays dynamic, so every branch over the result remains live and a
     * scene's interactive arm has to compile at a pose the pin never
     * serves it at.
     *
     * Narrow on five counts, each of them a way the answer could be WRONG
     * rather than merely unavailable:
     *   - the body must READ browser state. A helper returning the
     *     program's own constants is ordinary code that this compiler
     *     lowers as a function, and calling it browser-only would erase a
     *     call the scene means to make;
     *   - module level and synchronous, so the body closes over nothing
     *     whose value depends on when the call is asked about and its
     *     result is a value rather than a promise;
     *   - each argument must fold and bind a plain parameter;
     *   - not already on the stack, so recursion refuses;
     *   - and every statement and expression must fold, so a helper
     *     reaching anything this evaluator does not model answers nothing
     *     and lowers exactly as it does today.
     */
    private evaluateBrowserHelperCall(
        call: ts.CallExpression,
    ): Value["browserValue"] | undefined {
        const callee = this.context.unwrap(call.expression);
        if (!ts.isIdentifier(callee)) return undefined;
        const declaration = this.context.moduleFunctionDeclaration(callee);
        const body = declaration?.body;
        if (
            !body ||
            declaration.parameters.length !== call.arguments.length ||
            declaration.parameters.some(
                (parameter) =>
                    !ts.isIdentifier(parameter.name) ||
                    parameter.initializer !== undefined ||
                    parameter.dotDotDotToken !== undefined,
            ) ||
            functionKind(declaration) !== "plain" ||
            this.helperBodies.some((frame) => frame.body === body)
        ) {
            return undefined;
        }
        const cacheable = declaration.parameters.length === 0;
        if (cacheable && this.helperResults.has(declaration)) {
            return this.helperResults.get(declaration);
        }
        const bindings = new EmissionMap<
            string,
            NonNullable<Value["browserValue"]>
        >();
        let browserArgument = false;
        for (const [index, parameter] of declaration.parameters.entries()) {
            const value = this.browserValueOf(call.arguments[index]!);
            if (value === undefined || !ts.isIdentifier(parameter.name))
                return undefined;
            bindings.set(parameter.name.text, value);
            browserArgument ||=
                !isPrimitiveBrowserValue(value) &&
                this.isBrowserOnlyNode(call.arguments[index]!);
        }
        this.helperBodies.push({ body, bindings });
        let result: Value["browserValue"] | undefined;
        try {
            if (browserArgument || this.readsBrowserState(body)) {
                const outcome = this.evaluateBrowserStatements(body.statements);
                result = outcome?.returned ? outcome.value : undefined;
            }
        } finally {
            this.helperBodies.pop();
        }
        if (cacheable) this.helperResults.set(declaration, result);
        return result;
    }

    /**
     * Whether a helper body reads browser state at all.
     *
     * This is the gate that separates a query read from ordinary code:
     * `function count() { return 4; }` folds under every other rule here,
     * and answering for it would erase a native call the scene means to
     * make. Browser state always enters through a name -- `location`,
     * `window`, `document`, `devicePixelRatio` -- or a member of one, so
     * those are the nodes asked, and the existing predicate decides.
     */
    private readsBrowserState(body: ts.Node): boolean {
        let reads = false;
        const visit = (node: ts.Node): void => {
            if (reads) return;
            if (
                (ts.isIdentifier(node) ||
                    ts.isPropertyAccessExpression(node)) &&
                this.isBrowserOnlyNode(node)
            ) {
                reads = true;
                return;
            }
            ts.forEachChild(node, visit);
        };
        visit(body);
        return reads;
    }

    /**
     * One straight-line slice of a helper body: `const` bindings, an `if`
     * over a folded condition, and `return`.
     *
     * A folded `if` walks only the branch the query selects, which is what
     * lets the family's second guard read a parameter its first guard has
     * already proved absent. Running off the end without returning is a
     * distinct answer from refusing -- a taken `if` whose branch falls
     * through continues with the statements after it -- so the two are
     * separate outcomes. Anything else (a loop, a `let`, an assignment, a
     * call this evaluator cannot answer) refuses, and the helper then
     * lowers as it does today.
     */
    private evaluateBrowserStatements(
        statements: readonly ts.Statement[],
    ): HelperOutcome | undefined {
        for (const statement of statements) {
            if (ts.isVariableStatement(statement)) {
                if (variableKind(statement.declarationList) !== "const") {
                    return undefined;
                }
                for (const declaration of statement.declarationList
                    .declarations) {
                    if (
                        !ts.isIdentifier(declaration.name) ||
                        !declaration.initializer
                    ) {
                        return undefined;
                    }
                    const value = this.browserValueOf(declaration.initializer);
                    if (value === undefined) return undefined;
                    this.helperBodies
                        .at(-1)
                        ?.bindings.set(declaration.name.text, value);
                }
                continue;
            }
            if (ts.isIfStatement(statement)) {
                const taken = this.browserTruthy(
                    this.browserValueOf(statement.expression),
                );
                if (taken === undefined) return undefined;
                const branch = taken
                    ? statement.thenStatement
                    : statement.elseStatement;
                if (!branch) continue;
                const outcome = this.evaluateBrowserStatements(
                    ts.isBlock(branch) ? branch.statements : [branch],
                );
                if (outcome === undefined || outcome.returned) {
                    return outcome;
                }
                continue;
            }
            if (ts.isReturnStatement(statement)) {
                const value = statement.expression
                    ? this.browserValueOf(statement.expression)
                    : undefined;
                return value === undefined
                    ? undefined
                    : { returned: true, value };
            }
            return undefined;
        }
        return { returned: false };
    }

    /**
     * A `const` bound by the helper body under evaluation.
     *
     * Keyed by NAME within one body rather than by symbol, because this
     * compiler's neighbouring const fold records that the checker hands
     * back distinct symbol instances for a declaration name and a use of
     * it, so an identity map misses. A name is unambiguous here: a frame
     * holds only what its own body declared. What keeps it from answering
     * for a same-named identifier somewhere else is the containment test
     * -- resolving a module constant's initializer re-enters this
     * evaluator with nodes from outside every open body.
     */
    private helperBinding(
        identifier: ts.Identifier,
    ): Value["browserValue"] | undefined {
        for (let index = this.helperBodies.length - 1; index >= 0; index--) {
            const frame = this.helperBodies[index]!;
            if (
                identifier.getSourceFile() === frame.body.getSourceFile() &&
                identifier.pos >= frame.body.pos &&
                identifier.end <= frame.body.end
            ) {
                return frame.bindings.get(identifier.text);
            }
        }
        return undefined;
    }

    /**
     * The `new Promise((resolve) => ...)` head both frame waits share.
     *
     * Their shapes diverge only after it -- one is a bare
     * `requestAnimationFrame` call, the other a block that re-arms until a
     * condition holds -- so the executor test lives here and a pin that
     * moved the Promise form moves one place.
     */
    private promiseExecutor(
        expression: ts.Expression,
    ): { resolveName: string; body: ts.ConciseBody } | undefined {
        const head = promiseExecutor(
            this.context.unwrap(expression),
            (callee) => this.context.libraryGlobal(callee),
        );
        if (!head) return undefined;
        return {
            resolveName: head.resolve.text,
            body: head.executor.body,
        };
    }

    /**
     * `await new Promise<void>((r) => requestAnimationFrame(() => r()))` --
     * the single-frame yield a pinned scene uses to let one more frame draw
     * before it flags the canvas ready.
     *
     * `requestAnimationFrame` is a browser API with no native counterpart,
     * and what the wait buys in the browser is that the work scheduled
     * before it has landed by the time the capture happens. Before the
     * frame loop exists this runtime satisfies that by construction -- the
     * frame's own thread does that work before the draw that reads it --
     * so the yield is erased there. Inside the hoisted `startEngine`
     * continuation the statements around it already run at a frame
     * boundary, so the yield instead re-queues the rest of the
     * continuation to the NEXT boundary (`emitFrameYieldRequeue`), which
     * is what keeps "one more frame has drawn" true. Either way the shape
     * is matched structurally rather than by counting `new Promise`,
     * because a multi-frame wait or one that resolves on some other
     * condition is NOT this and must keep refusing.
     */
    public isFrameYield(expression: ts.Expression): boolean {
        const executor = this.promiseExecutor(expression);
        if (!executor) return false;
        const resolveName = executor.resolveName;
        const raf = this.context.unwrap(executor.body as ts.Expression);
        if (
            !ts.isCallExpression(raf) ||
            !this.isDefaultRequestAnimationFrameCall(raf) ||
            raf.arguments.length !== 1
        ) {
            return false;
        }
        const callback = argumentAt(raf, 0);
        if (!ts.isArrowFunction(callback) || callback.parameters.length !== 0) {
            return false;
        }
        const resolveCall = this.context.unwrap(callback.body as ts.Expression);
        return (
            ts.isCallExpression(resolveCall) &&
            ts.isIdentifier(resolveCall.expression) &&
            resolveCall.expression.text === resolveName &&
            resolveCall.arguments.length === 0
        );
    }

    /**
     * The one bounded two-frame wait the pin gives Scene 117:
     *
     * ```ts
     * new Promise((resolve) =>
     *     requestAnimationFrame(() => requestAnimationFrame(resolve)))
     * ```
     *
     * This is deliberately not a recursive/counting matcher. The initial
     * Scene 117 PR used a loop around single-frame promises; review replaced
     * it with this closed two-RAF expression before the pinned commit. Native
     * runs the post-start continuation on the frame conductor, after the
     * initial draw, and applies its CPU sprite mutation before the following
     * draw, so these two settling turns have no additional state to drain.
     * Any third callback, callback body, argument, or different Promise
     * executor remains outside the contract and keeps refusing.
     */
    public isBoundedNestedFrameYield(expression: ts.Expression): boolean {
        const executor = this.promiseExecutor(expression);
        if (!executor) return false;
        const outer = this.context.unwrap(executor.body as ts.Expression);
        if (
            !ts.isCallExpression(outer) ||
            !this.isDefaultRequestAnimationFrameCall(outer) ||
            outer.arguments.length !== 1
        ) {
            return false;
        }
        const callback = argumentAt(outer, 0);
        if (!ts.isArrowFunction(callback) || callback.parameters.length !== 0) {
            return false;
        }
        const inner = this.context.unwrap(callback.body as ts.Expression);
        return (
            ts.isCallExpression(inner) &&
            this.isDefaultRequestAnimationFrameCall(inner) &&
            inner.arguments.length === 1 &&
            identifierText(argumentAt(inner, 0)) === executor.resolveName
        );
    }

    /**
     * The bounded multi-frame drain a scene uses to let its own pipeline
     * rebuilds settle before it flags the canvas ready:
     *
     * ```
     * await new Promise<void>((resolve) => {
     *     const wait = (): void =>
     *         (cond ? resolve() : void requestAnimationFrame(wait));
     *     wait();
     * });
     * ```
     *
     * This is NOT the single-frame yield above and must not be erased: the
     * condition is the scene's own, and what the wait buys is that the
     * frames it names have actually drawn. The port keeps the condition
     * and defers the capture behind it, which is the native reading of
     * "set `dataset.ready` after this resolves" -- the harness waits on
     * that flag, so a capture taken earlier is a different frame.
     *
     * Returns the condition, or undefined when the shape is anything else.
     */
    public frameDrainCondition(
        expression: ts.Expression,
    ): ts.Expression | undefined {
        const executor = this.promiseExecutor(expression);
        if (
            !executor ||
            !ts.isBlock(executor.body) ||
            executor.body.statements.length !== 2
        ) {
            return undefined;
        }
        const resolveName = executor.resolveName;
        const [declaration, invocation] = executor.body.statements;
        if (
            !declaration ||
            !ts.isVariableStatement(declaration) ||
            declaration.declarationList.declarations.length !== 1
        ) {
            return undefined;
        }
        const declared = declaration.declarationList.declarations[0]!;
        if (
            !ts.isIdentifier(declared.name) ||
            !declared.initializer ||
            !ts.isArrowFunction(declared.initializer) ||
            declared.initializer.parameters.length !== 0
        ) {
            return undefined;
        }
        const waitName = declared.name.text;
        // The body is `cond ? resolve() : void requestAnimationFrame(wait)`.
        const body = this.context.unwrap(
            declared.initializer.body as ts.Expression,
        );
        if (!ts.isConditionalExpression(body)) return undefined;
        const resolved = this.context.unwrap(body.whenTrue);
        if (
            !ts.isCallExpression(resolved) ||
            !ts.isIdentifier(resolved.expression) ||
            resolved.expression.text !== resolveName ||
            resolved.arguments.length !== 0
        ) {
            return undefined;
        }
        // `void f()` is how both drain scenes discard the scheduling
        // call's result inside a conditional expression, and the only way
        // any corpus scene spells it. Another spelling falls through to
        // the refusal, which is what a matcher whose whole justification
        // is refusing to over-match should do.
        let scheduled = this.context.unwrap(body.whenFalse);
        if (ts.isVoidExpression(scheduled)) {
            scheduled = this.context.unwrap(scheduled.expression);
        }
        if (
            !ts.isCallExpression(scheduled) ||
            !this.isDefaultRequestAnimationFrameCall(scheduled) ||
            scheduled.arguments.length !== 1 ||
            identifierText(argumentAt(scheduled, 0)) !== waitName
        ) {
            return undefined;
        }
        // The executor's second statement primes the loop with `wait()`.
        const primed =
            invocation && ts.isExpressionStatement(invocation)
                ? this.context.unwrap(invocation.expression)
                : undefined;
        if (
            !primed ||
            !ts.isCallExpression(primed) ||
            !ts.isIdentifier(primed.expression) ||
            primed.expression.text !== waitName ||
            primed.arguments.length !== 0
        ) {
            return undefined;
        }
        return body.condition;
    }

    /**
     * The escaping-continuation Promise: an executor whose whole body
     * stores `resolve` in a binding declared outside it, so what completes
     * the wait is a callback the scene installs rather than a frame count.
     *
     * ```ts
     * let resolveFrozen!: () => void;
     * const frozen = new Promise<void>((resolve) => {
     *     resolveFrozen = resolve;
     * });
     * ```
     *
     * It is the fourth shape over the shared `promiseExecutor` head and it
     * is deliberately the narrowest: the body must be that one assignment
     * and nothing else, and the assigned value must be `resolve` itself.
     * An executor that also schedules, calls `resolve`, or stores a wrapper
     * around it is a different claim about WHEN the wait ends, and falls
     * through to the refusal the other three leave in place.
     *
     * Returns the binding `resolve` escapes into, so the caller can bind it
     * to the latch the await waits on.
     */
    public escapingResolveTarget(
        expression: ts.Expression,
    ): ts.Identifier | undefined {
        const executor = this.promiseExecutor(expression);
        if (!executor) return undefined;
        // A block body must be that one statement and nothing else; a
        // concise body IS the expression. Narrowed rather than cast, so a
        // two-statement block cannot reach the expression path at all.
        const body = executor.body;
        const statement = ts.isBlock(body)
            ? body.statements.length === 1
                ? body.statements[0]
                : undefined
            : undefined;
        const assignment = ts.isBlock(body)
            ? statement && ts.isExpressionStatement(statement)
                ? this.context.unwrap(statement.expression)
                : undefined
            : this.context.unwrap(body);
        if (
            !assignment ||
            !ts.isBinaryExpression(assignment) ||
            assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
            !ts.isIdentifier(assignment.left)
        ) {
            return undefined;
        }
        const assigned = this.context.unwrap(assignment.right);
        return ts.isIdentifier(assigned) &&
            assigned.text === executor.resolveName
            ? assignment.left
            : undefined;
    }

    public isBrowserInstrumentationCall(call: ts.CallExpression): boolean {
        const callee = namedMember(this.context.checker, call.expression);
        const objectInstrumentation =
            callee !== undefined &&
            this.context.libraryGlobal(callee.expression) === "Object" &&
            // Writing into a browser object instruments the page; writing
            // into the scene's own data is an ordinary store.
            (callee.name === "assign" || callee.name === "defineProperty") &&
            call.arguments[0] !== undefined &&
            this.isBrowserOnlyNode(call.arguments[0]);
        const deviceEvent =
            callee?.name === "addEventListener" &&
            namedMember(this.context.checker, callee.expression)?.name ===
                "_device";
        return objectInstrumentation || deviceEvent;
    }
}

/** The comparison a relational token performs, if it is one. */
function relationalOperator(
    kind: ts.SyntaxKind,
): ((left: number, right: number) => boolean) | undefined {
    switch (kind) {
        case ts.SyntaxKind.GreaterThanToken:
            return (left, right) => left > right;
        case ts.SyntaxKind.GreaterThanEqualsToken:
            return (left, right) => left >= right;
        case ts.SyntaxKind.LessThanToken:
            return (left, right) => left < right;
        case ts.SyntaxKind.LessThanEqualsToken:
            return (left, right) => left <= right;
        default:
            return undefined;
    }
}

/** `null` or `undefined`: the two values `??` and `== null` select alike. */
function isNullishBrowserValue(
    value: NonNullable<Value["browserValue"]>,
): boolean {
    return value.kind === "null" || value.kind === "undefined";
}

/**
 * `===` over two folded browser values, or undefined when either side is
 * unknown or is an object (which compares by identity).
 */
function strictlyEqualBrowserValues(
    left: Value["browserValue"] | undefined,
    right: Value["browserValue"] | undefined,
): boolean | undefined {
    if (!left || !right) return undefined;
    if (left.kind !== right.kind) return false;
    // One Window object, and an object of another known identity is not it.
    if (left.kind === "object" && right.kind === "object") {
        const known = (value: typeof left): boolean =>
            value.window === true ||
            value.primaryCanvas === true ||
            value.moduleUrl === true;
        if (left.window === true || right.window === true)
            return known(left) && known(right)
                ? left.window === right.window
                : undefined;
    }
    if (
        left.kind === "object" ||
        right.kind === "object" ||
        left.kind === "dom-rect" ||
        right.kind === "dom-rect" ||
        left.kind === "search-params" ||
        right.kind === "search-params"
    ) {
        return undefined;
    }
    if (isNullishBrowserValue(left)) return true;
    if (left.kind === "boolean" && right.kind === "boolean") {
        return left.value === right.value;
    }
    if (left.kind === "number" && right.kind === "number") {
        return left.value === right.value;
    }
    if (left.kind === "string" && right.kind === "string") {
        return left.value === right.value;
    }
    return undefined;
}
