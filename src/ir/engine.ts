import {
    DISPATCH_CUSTOM_EVENTS,
    FORM_NAMED_ITEM,
    GLOBAL_DEFINE_PROPERTY,
    READ_PACKAGED_ARRAY_BUFFER,
    WINDOW_HOOK,
} from "./synthetic-intrinsics.js";
import { localAssetPath } from "../asset-source.js";
import { resolveBundledAsset } from "../compiler/assets.js";
import { readablePackagedAsset } from "../compiler/static-fetch.js";
import ts from "typescript";
import { parseNodeParticleSource } from "@babylonjs/lite";
import { uiSelectorId } from "../ui-selector.js";
import { engineOperation, PHYSICS_PRIVATE } from "../engine-operations.js";
import {
    locationProperty,
    moduleRelativeUrl,
    packagedModuleUrl,
    type LocationProperty,
} from "../compiler/deployment.js";
import {
    PAGE_ENTRY_IMPORT_UNDECIDED,
    PAGE_ENTRY_IMPORT_UNREACHED,
} from "../compiler/page-loader.js";
import { CACHE_MODES } from "../compiler/http.js";
import {
    CONTAINER_METHOD_FACTS,
    LIBRARY_CALL_FACTS,
} from "../compiler/library-call-facts.js";
import { sharedUpstreamStore } from "../upstream-source.js";
import { browserGeneratedString } from "../compiler/browser-generated-string.js";
import { isImportMetaUrlSyntax } from "../typescript-module-specifiers.js";
import { moduleRelativeAssetHelper } from "../compiler/module-relative-assets.js";
import {
    givesTheSameAnytime,
    hasEffects,
    hasOwnEffect,
    type AccessorReads,
} from "./effects.js";
import {
    runsUnwritten,
    unwrittenCalls,
    type UnwrittenCalls,
} from "./unwritten-calls.js";
import { splitCreationCases } from "./case-split.js";
import {
    closedRunContext,
    liftShaderSourceBuilders,
} from "./shader-builders.js";
import { literalAliases, type LiteralAliases } from "./literal-aliases.js";
import { memo } from "./memo.js";
import { StaticAccess } from "./static-access.js";
import { PURE_STRING_METHODS } from "./string-methods.js";
import {
    isEffectFunction,
    type EffectFunction,
    passedArgument,
} from "../compiler/parameter-effects.js";
import {
    opensCanvasReadyGate,
    UI_LINK_TAGS,
} from "../compiler/ui-operations.js";
import {
    isInstrumentationHostGlobal,
    readsScreen,
} from "../compiler/host-globals.js";
import { hasOnlyReportingEffects } from "../compiler/canvas-instrumentation.js";
import {
    calledFunction,
    CompilerSymbols,
    declaredIn,
    GLOBAL_OBJECT_NAMES,
    isHostProperty,
    libraryGlobal,
    isTopLevelWindow,
    libraryName,
    pinnedConstantProperty,
    pinnedInterfaceType,
} from "../compiler/symbols.js";
import { sharedPinnedContext } from "../lowering/context.js";
import {
    pinnedToneMapping,
    toneMappingExportNames,
} from "../pinned-tone-mapping.js";
import {
    activationOrderIsUnobservable,
    reactionOrderIsUnobservable,
} from "../compiler/continuation-order.js";
import { EvaluationOrder } from "../compiler/evaluation-order.js";
import { ClassHierarchy } from "../compiler/class-members.js";
import { engineBodies } from "../compiler/engine-bodies.js";
import type { EntryOptions } from "../compiler/entry-options.js";
import type { HostPage, ResolvedCompileOptions } from "../compiler/types.js";
import { hostUiTags } from "../compiler/host-ui.js";
import {
    isSupportedFunction,
    staticIterationCall,
    unwrapExpression,
} from "../compiler/syntax.js";
import { isFrameYield } from "../compiler/promise-executor.js";
import {
    CANVAS_FUNCTION_MEMBERS,
    canvasSizeAxis,
    NATIVE_FUNCTION_GLOBALS,
} from "../compiler/canvas.js";
import { numberFormatOf } from "../compiler/number-intrinsics.js";
import {
    foldBinary,
    foldLibraryCall,
    foldTemplate,
    foldUnary,
    madeAs,
    madeBy,
    generationTruthy,
    isGenerationScalar,
    knownMethodCall,
    takesRight,
    UNKNOWN_AT_GENERATION,
    type GenerationValue,
} from "./fold.js";
import { isSampleCount } from "../compiler/option-helpers.js";
import { mutatingArrayMethods } from "../compiler/receiver-methods.js";
import { isSceneNodeHandle } from "./engine-dispatch.js";
import {
    isArrayOrTupleType,
    closedPropertyNames,
    admitsUndefined,
    holdsOnly,
    isWindowMeasure,
    mayBeFunction,
    presentMembers,
    unionMembers,
} from "../compiler/type-facts.js";
import { fieldLocation, helperHandleRead } from "../compiler/properties.js";
import { helperDataValue } from "./engine-data-reads.js";
import {
    canvasContextIds,
    implicitEngineCanvasIds,
    primaryCanvasIds,
    type PrimaryCanvasContext,
} from "../compiler/browser-erasure.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import {
    PINNED_PACKAGE,
    pinnedOperationCall,
    pinnedOperationCallee,
} from "./frontend.js";
import { hoistNestedAwaits } from "./hoist-awaits.js";
import { knownEngineSampleCount } from "../compiler/engine-samples.js";
import {
    EQUALITY_OPERATORS,
    engineCallName,
    isGlobalObject,
    isUndefinedConstant,
    freshFunctionId,
    freshLocalId,
    frozenArgument,
    type IrArgument,
    type IrBlock,
    type IrCallee,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrObjectMember,
    type IrPlace,
    type IrProgram,
    type IrStatement,
    localInitializer,
    recordLocalInitializer,
    soleClassMethod,
    unview,
} from "./model.js";
import { libraryArguments, libraryStores, literalMembers } from "./literals.js";
export {
    engineCallName,
    localInitializer,
    UNKNOWN_AT_GENERATION,
    unview,
    type GenerationValue,
};
import {
    argumentAt,
    calleeOperand,
    containsReturn,
    nestedBlocks,
    readsThis,
    rewriteFunction,
    rewriter,
    someExpression,
    walkFunction,
    walker,
} from "./walk.js";
import { engineHandleKind } from "./storage.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import { sceneNodeTransformDescriptor } from "../scene-node-transform-descriptor.js";
import {
    foldedSearchParamGet,
    foldedSearchParamHas,
} from "../compiler/search-params.js";
import { refuse, refusalUnit } from "./refusal.js";
import {
    gltfProducerCallRefusal,
    gltfProducerShape,
    gltfProducerStandIn,
    producedGltfDocument,
} from "../compiler/executed-gltf-function.js";
import {
    bakeExecutedVideoFunction,
    executedVideoFunctionShape,
    type ExecutedVideoBake,
} from "../compiler/executed-video-function.js";
import { findRepositoryRoot } from "../upstream-source.js";
import { dirname, resolve } from "node:path";
import {
    executeApplicationFunction,
    type ExecutedArgument,
} from "../compiler/executed-application-function.js";
import {
    decodedGzipBase64Json,
    isGzipBase64JsonDecoder,
    isInputNameAliasRestorer,
    restoreInputNameAliases,
} from "../compiler/compressed-json.js";

/**
 * The generation stage of an engine program, between the frontend and
 * storage: what generation knows of the browser host and of the engine,
 * folded into the IR in place.
 *
 * - The entry wrapper: `main().catch(handler)` at the top level, `main`
 *   an async function nothing else calls, each of whose awaits awaits an
 *   engine operation the native runtime completes before it returns,
 *   becomes a synchronous `main()`; its exceptions reach the native
 *   uncaught-error report, the handler's job in the browser. A handler
 *   that goes on with the engine keeps `main` as written, a realm program.
 * - The canvas a program finds is the PAL surface: an engine operation's
 *   canvas argument becomes `undefined`, its `dataset` writes are erased
 *   where they write instrumentation or the program reads none back, and
 *   so is the canvas itself, and the timings
 *   (`performance.now()`), once nothing else reads them. A realm
 *   program's canvas is the window document's primary canvas instead:
 *   `createEngine` keeps it, and so do its `dataset` writes. Outside a
 *   realm, the canvas an engine operation takes as its surface, and a
 *   parameter every call site passes it to, is the surface itself
 *   (`EngineFacts.surfaceCanvases`): the parameter and its arguments go,
 *   its lookup is erased, and its size reads are the engine's.
 * - A module-relative asset helper's call against the module's own URL
 *   (`demoAssetUrl("./model.glb", import.meta.url)`), its path known,
 *   is the package path it folds to.
 *
 * Anything else of the browser stays, and emission refuses it. A program
 * that reaches no engine operation is left as it is.
 */
export interface EngineFacts {
    /** Whether the program calls the pinned package's engine. */
    readonly engine: boolean;
    /**
     * The browser entry wrapper (`main().catch(handler)`), when there is
     * one: the entry calls it synchronously once its awaits settle, and as
     * written in a realm program.
     */
    readonly entryWrapper: IrFunction | undefined;
    /**
     * Whether the program keeps asynchronous functions after settling (an
     * await of something other than an engine operation the runtime
     * completes before it returns): it runs as a realm application, on
     * an event loop. A node material's block loader, which only generation
     * runs (`nodeBlockLoaderFunctions`), is not one of them.
     */
    readonly realm: boolean;
    /** Worker modules and locally entangled ports share the realm message loop. */
    readonly messaging: boolean;
    /** The awaits of engine operations the stage settled. */
    readonly settledAwaits: readonly ts.Node[];
    /** The canvas lookups and instrumentation writes the stage erased. */
    readonly erasedBrowser: readonly ts.Node[];
    /**
     * The primary canvas ids the document creates its canvas under before
     * the program looks it up: a realm program's engine canvas the realm
     * main creates in the window document (`implicitEngineCanvasIds`), or
     * a presentation host's canvas (`hostPresentation`). At most one.
     */
    readonly primaryCanvasIds: readonly string[];
    /**
     * Whether the program's engine is its presentation host
     * (`hostPresentation`): created first in the entry, started last.
     */
    readonly presentationHost: boolean;
    /**
     * Whether a realm program writes its canvas's `dataset.ready`
     * (`opensCanvasReadyGate`): the window capture waits for it.
     */
    readonly canvasReadyGate: boolean;
    /**
     * In a realm program without a canvas ready gate, the await the IR
     * does not settle that keeps it asynchronous: the engine reach refuses
     * it unless an operation of the program needs an application realm,
     * which then runs it as a window application too.
     */
    readonly ungatedAwait?: ts.Node;
    /**
     * The local holding the program's engine (`createEngine`'s result):
     * the engine every operation runs on.
     */
    readonly engineLocal: IrLocal | undefined;
    /**
     * All locals across distinct functions holding a `createEngine` result
     * (e.g. mutually-exclusive scene runners in a multi-scene realm demo).
     */
    readonly engineLocals: ReadonlySet<IrLocal>;
    /**
     * Outside a realm, the canvases that are the engine's surface
     * (`surfaceCanvasLocals`): no storage holds one, and a read of its
     * size is the engine's (`canvasSizeAxis`).
     */
    readonly surfaceCanvases: ReadonlySet<IrLocal>;
    /**
     * In a realm or under a presentation host, the locals holding the
     * document's canvas and the parameters every call passes one
     * (`withPassedParameters`): a retained UI canvas whose client box is
     * the engine surface's (`canvasSizeAxis`), as a primary canvas's.
     */
    readonly documentCanvases: ReadonlySet<IrLocal>;
    /**
     * The locals holding the canvas the program's createEngine takes, and
     * the parameters every call passes one (`engineCreationCanvases`): what
     * pointer lock targets.
     */
    readonly engineCanvases: ReadonlySet<IrLocal>;
}

/**
 * A navigation of the window, and its kind: `location.assign`,
 * `location.replace` or a store to
 * the window's `location.search` or `location.href` (`location`); a link's
 * href store, which then navigates when followed: an `HTMLAnchorElement`
 * or `HTMLAreaElement` (`link`), or a host page's element whose tag
 * `pageTag` names one of `UI_LINK_TAGS`, whatever its declared type
 * (`page-link`). A program that navigates is a window application.
 */
export function windowNavigation(
    expression: IrExpression,
    checker: ts.TypeChecker,
    pageTag?: (object: IrExpression) => string | undefined,
): "location" | "link" | "page-link" | undefined {
    if (
        expression.kind === "call" &&
        expression.callee.kind === "intrinsic" &&
        (expression.callee.name === "location.assign" ||
            expression.callee.name === "location.replace")
    )
        return "location";
    if (expression.kind !== "assign" || expression.target.kind !== "property")
        return undefined;
    const { name, object } = expression.target;
    if (name === "href" && UI_LINK_TAGS.includes(pageTag?.(object) ?? ""))
        return "page-link";
    const link = libraryName(checker.getNonNullableType(object.type));
    if (
        name === "href" &&
        (link === "HTMLAnchorElement" || link === "HTMLAreaElement")
    )
        return "link";
    const owner = unview(object);
    return owner.kind === "global" &&
        owner.name === "location" &&
        (name === "search" || name === "href")
        ? "location"
        : undefined;
}

/** Whether a page at `href` navigating to `url` keeps its query: another document's, which the window refuses, is not one. */
export function staysAtQuery(url: string, href: string): boolean {
    const page = new URL(href);
    const target = URL.parse(url, href);
    return (
        !target ||
        target.origin !== page.origin ||
        target.pathname !== page.pathname ||
        target.search === page.search
    );
}

/**
 * Whether a navigation (`windowNavigation`) leaves the page, at `href`, the
 * query it has: to an object URL, to another document, which the window
 * refuses, to a URL generation knows whose query is the page's, or, where
 * the page has none, to its own URL parameters are only deleted from.
 */
export function keepsQuery(navigation: IrExpression, href: string): boolean {
    if (navigation.kind === "assign") {
        const { target, operator, value } = navigation;
        if (operator !== undefined || target.kind !== "property") return false;
        if (target.name === "search") {
            const search = generationValue(value);
            if (typeof search !== "string") return false;
            const to = new URL(href);
            to.search = search;
            return staysAtQuery(to.href, href);
        }
        return keeps(value);
    }
    const [target] = navigation.kind === "call" ? navigation.arguments : [];
    return target !== undefined && !target.spread && keeps(target.value);

    function keeps(value: IrExpression): boolean {
        if (objectUrlArgument(value)) return true;
        const known = generationValue(value);
        if (typeof known === "string") return staysAtQuery(known, href);
        const read = heldValue(value);
        const helper = programCallee(read);
        const returned = helper && returnedLast(helper);
        if (!returned || new URL(href).search !== "") return false;
        const at = unview(returned.returned);
        const url = at.kind === "property" ? unview(at.object) : undefined;
        if (
            at.kind !== "property" ||
            at.name !== "href" ||
            url?.kind !== "local" ||
            url.local.reassigned
        )
            return false;
        const made = heldValue(url);
        const [from, ...base] =
            made.kind === "new-intrinsic" && made.name === "URL"
                ? made.arguments
                : [];
        return (
            from !== undefined &&
            base.length === 0 &&
            generationValue(from.value) === href &&
            returned.before.every(
                (statement) =>
                    (statement.kind === "declare" &&
                        statement.local === url.local) ||
                    (statement.kind === "expression" &&
                        deletesParameter(statement.value, url.local)),
            )
        );
    }
}

/** Whether `value` is `url.searchParams.delete(name)` of a URL `url` holds, by a name generation knows. */
function deletesParameter(value: IrExpression, url: IrLocal): boolean {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        value.callee.name !== "URLSearchParams.prototype.delete" ||
        !value.callee.receiver ||
        !value.arguments.every(
            (each) =>
                !each.spread && typeof generationValue(each.value) === "string",
        )
    )
        return false;
    const parameters = unview(value.callee.receiver);
    const owner =
        parameters.kind === "property" && parameters.name === "searchParams"
            ? unview(parameters.object)
            : undefined;
    return owner?.kind === "local" && owner.local === url;
}

/** Whether the program navigates the window (`windowNavigation`). */
function navigatesWindow(program: IrProgram, checker: ts.TypeChecker): boolean {
    return someExpression(
        program,
        (expression) => windowNavigation(expression, checker) !== undefined,
    );
}

/** A read, a call or an `in` test's key of the Window's `showDirectoryPicker`, which the runtime's Window then has. */
export function namesDirectoryPicker(expression: IrExpression): boolean {
    const name =
        expression.kind === "property"
            ? expression.name
            : expression.kind === "call" && expression.callee.kind === "method"
              ? expression.callee.name
              : expression.kind === "constant"
                ? expression.value
                : undefined;
    return name === "showDirectoryPicker";
}

/** Whether the program asks its window's realm for the screen's measures (`readsScreen`) or a folder. */
function asksWindow(program: IrProgram): boolean {
    return someExpression(
        program,
        (expression) =>
            (expression.kind === "global" && readsScreen(expression.name)) ||
            namesDirectoryPicker(expression),
    );
}

/**
 * Retained elements, media handles and the GPU adapter need the Window; data
 * jobs use its realm loop.
 */
function needsApplicationRealm(program: IrProgram): boolean {
    return someExpression(program, (expression) => {
        if (
            expression.kind === "global" &&
            (expression.windowUse === "event-target" ||
                expression.name === "navigator.gpu")
        )
            return true;
        if (
            expression.kind === "new-intrinsic" &&
            (expression.name === "Blob" ||
                expression.name === "MediaStream" ||
                expression.name === "AudioContext")
        )
            return true;
        if (
            expression.kind === "call" &&
            expression.callee.kind === "intrinsic" &&
            (expression.callee.name === "indexedDB.open" ||
                expression.callee.name === "createImageBitmap" ||
                expression.callee.name ===
                    "OffscreenCanvas.prototype.convertToBlob")
        )
            return true;
        // An optional receiver still needs the document when the call executes.
        const symbol = expression.type.getNonNullableType().getSymbol();
        return symbol !== undefined && isUiElementHandleType(symbol);
    });
}

export function engineStage(
    program: IrProgram,
    checker: ts.TypeChecker,
    canvas: IrPrimaryCanvasContext,
    location?: (property: LocationProperty) => string | undefined,
    order?: ReactionOrderContext,
    /**
     * Where the program is in a worker application, whether it is a worker
     * module, whose realm no window capture waits on; undefined elsewhere.
     * Either runs on a realm's loop.
     */
    worker?: { readonly module: boolean },
    compileOptions?: ResolvedCompileOptions,
): EngineFacts {
    const workerModule = worker?.module === true;
    if (order)
        reactionsAtOnce.set(checker, (call) =>
            reactionOrderIsUnobservable(order, call),
        );
    if (location) foldLocation(program, location);
    if (program.loader) settleLoader(program, program.loader);
    dropUncalledDeclarations(program);
    // A page running startup scripts is a window application: its scripts
    // and its entry share the window realm's loop, where its awaits wait.
    const pageRealm = program.startup.length > 0;
    const messaging =
        worker !== undefined ||
        someExpression(
            program,
            (expression) =>
                expression.kind === "new-intrinsic" &&
                expression.name === "MessageChannel",
        );
    const engine = someExpression(
        program,
        (expression) => engineCallName(expression) !== undefined,
    );
    // What generation reads of the program's locals (a created element's tag,
    // a style sheet's text) is their initializers, and of its parameters what
    // each call site passes: a pass that changed the program records them
    // again for the next ones.
    const recordValues = (): void => {
        recordLocalInitializers(program, checker);
        recordParameterArguments(program, checker);
    };
    // A page without an engine runs on the window's document: a program
    // holding one of its elements is a realm program.
    if (!engine) {
        if (!pageRealm) dropEntryReporter(program, checker);
        let dispatches = false;
        if (!workerModule) {
            for (const fn of program.functions)
                rewriteFunction(fn, (expression) => {
                    if (expression.kind !== "call") return undefined;
                    const dispatch = matchCallFoldRule(
                        expression,
                        CUSTOM_EVENT_DISPATCH,
                        checker,
                    );
                    if (dispatch) dispatches = true;
                    return dispatch;
                });
        }
        hoistNestedAwaits(program, checker);
        recordValues();
        const realm =
            pageRealm ||
            messaging ||
            dispatches ||
            asksWindow(program) ||
            needsApplicationRealm(program);
        return {
            engine,
            entryWrapper: undefined,
            messaging,
            realm,
            settledAwaits: [],
            erasedBrowser: program.erasedBrowser,
            primaryCanvasIds: [],
            presentationHost: false,
            // Its capture waits for the canvas it raises, as an engine
            // program's does.
            canvasReadyGate:
                realm && writesCanvasReady(program, canvasLocals(program)),
            engineLocal: undefined,
            engineLocals: new Set(),
            surfaceCanvases: new Set(),
            documentCanvases: new Set(),
            engineCanvases: new Set(),
        };
    }
    foldPinnedConstants(program, checker);
    applyPinnedHandleMemberRules(program, checker, "statement");
    hoistEngineArguments(program);
    // Before the awaits settle: a fetch it folds awaits nothing any more,
    // nor does a branch generation does not take (a debug import).
    recordValues();
    const foldedEarly = [
        foldGltfProducers(program, checker),
        foldVideoProducers(program, checker),
        foldCompressedJson(program, checker),
        foldModuleRelativeAssets(program, checker),
    ].some(Boolean);
    if (foldedEarly) {
        recordValues();
    }
    foldPackagedFetches(program, compileOptions);
    foldTopLevelWindowIdentity(program);
    foldGlobalDefinitions(program);
    wrapPinnedOperationValues(program, checker);
    foldEventHandlerStores(program);
    applyPinnedHandleMemberRules(program, checker, "expression");
    pruneSettledBranches(program);
    if (unrollLiteralMap(program)) {
        recordValues();
        pruneSettledBranches(program);
    }
    const helpers = pageRealm
        ? []
        : settleAwaitedHelpers(program, checker, order);
    // A top-level await settles in the entry itself.
    const topLevel =
        program.entry.async && !pageRealm
            ? (settleAwaits(program.entry, checker) ?? [])
            : [];
    const wrapper = settleEntryWrapper(program, checker, !pageRealm);
    // Once the folds and the settled awaits took theirs.
    hoistNestedAwaits(program, checker);
    // A settled frame yield's promise is gone: its executor's functions too.
    const settledAwaits = [
        ...helpers,
        ...topLevel,
        ...(wrapper?.settled ?? []),
    ];
    dropUnreachedFunctions(
        program,
        settledAwaits
            .map((node) => frameYields.get(node))
            .filter((promise) => promise !== undefined),
    );
    unpackDestructuredArrays(program);
    inlineEngineAliases(program);
    inlineGlobalAliases(program, checker);
    recordValues();
    if (unrollDocumentLoops(program, checker)) recordValues();
    if (unrollParticleSystemLoops(program, checker)) recordValues();
    if (unrollLiteralForEach(program)) recordValues();
    if (unrollLiteralMap(program)) recordValues();
    // What each call passes is all the callbacks' pass reads.
    const inlined = inlineHelpers(program, checker);
    if (inlined) recordParameterArguments(program, checker);
    if (inlinePassedCallbacks(program, checker) || inlined) recordValues();
    // A canvas helper's data URL is generation's, each unrolled or inlined
    // call's its own; the helper then goes.
    if (foldBrowserGeneratedStrings(program, checker)) {
        dropUncalledDeclarations(program);
        recordValues();
    }
    if (declareAssignedEngine(program)) recordValues();
    const engines_ = engineLocals(program);
    let engine_: IrLocal | undefined = engines_.values().next().value;
    foldShaderSources(program);
    liftShaderSourceBuilders(program, checker);
    foldModuleRelativeAssets(program, checker);
    // The folds replaced initializers and arguments: what follows reads
    // the folded ones.
    recordValues();
    foldQueries(program);
    eraseUnreadHandleExpandos(program, checker);
    pruneSettledBranches(program);
    flattenLiteralSpreads(program);
    splitCreationCases(program, checker);
    // The split replaced creations locals are declared with.
    recordValues();
    const generationOnly = nodeBlockLoaderFunctions(program);
    // A worker application's programs run on their realms' loops, and a
    // program that navigates the window or asks it for its screen or a folder is a
    // window application.
    const realm =
        pageRealm ||
        messaging ||
        program.functions.some((fn) => fn.async && !generationOnly.has(fn)) ||
        navigatesWindow(program, checker) ||
        asksWindow(program);
    const presentationHost =
        !engine_ && !realm && !canvas.options.hostPage
            ? hostPresentation(program, canvas)
            : undefined;
    if (!engine_ && presentationHost) {
        engine_ = presentationHost;
        engines_.add(presentationHost);
    }
    const canvases = canvasLocals(program);
    const surfaces = realm
        ? engineCanvasLocals(program)
        : surfaceCanvasLocals(program, canvases);
    if (dropParameters(program, surfaces)) recordValues();
    // A canvas a parameter holds is the one every call passes it.
    const erasedHost = eraseBrowserHost(
        program,
        checker,
        realm,
        new Set([...withPassedParameters(program, canvases), ...surfaces]),
    );
    // Once the erasures dropped what only instrumentation held; a branch
    // on a member it folds is settled.
    if (settleGlobalExpandos(program, checker)) {
        recordValues();
        pruneSettledBranches(program);
    }
    const canvasReadyGate = realm && writesCanvasReady(program, canvases);
    // A window realm's capture waits for its canvas's `data-ready`; one the
    // program never raises is the run's, which a window-frame capture takes
    // at the window's first frame, before the asynchronous entry draws.
    // Generation does not know the run's capture mode: an ungated realm
    // program is one only where the engine reach's `ungatedAwait` check
    // allows it.
    let ungatedAwait: ts.Node | undefined;
    if (realm && !canvasReadyGate && !workerModule) {
        const kept = program.functions.find(
            (fn) => fn.async && !generationOnly.has(fn),
        );
        if (!kept)
            refuse(
                canvas.sourceFile,
                "An engine program on a page running startup scripts, without a canvas ready gate, is not reached yet: its window realm's capture would precede its first drawn frame.",
            );
        ungatedAwait = unsettledAwait(kept, checker)?.node ?? kept.declaration;
    }
    const erasedSurfaces = eraseSurfaceCanvases(program, surfaces);
    if (engine_ && !realm) deferHostLookups(program, engine_);
    return {
        engine,
        entryWrapper: wrapper?.function,
        messaging,
        realm,
        settledAwaits,
        erasedBrowser: [
            ...program.erasedBrowser,
            ...erasedHost,
            ...erasedSurfaces,
        ],
        primaryCanvasIds: realm
            ? implicitEngineCanvasIds(
                  canvas,
                  hostUiTags(canvas.options.hostPage?.hostUi),
                  (message) => refuse(canvas.sourceFile, message),
              )
            : presentationHost
              ? [...primaryCanvasIds(canvas)]
              : [],
        presentationHost: presentationHost !== undefined,
        canvasReadyGate,
        ...(ungatedAwait ? { ungatedAwait } : {}),
        engineLocal: engine_,
        engineLocals: engines_,
        surfaceCanvases: surfaces,
        documentCanvases:
            realm || presentationHost
                ? withPassedParameters(program, canvases)
                : new Set(),
        engineCanvases: engineCreationCanvases(program),
    };
}

/**
 * The locals, never reassigned, createEngine takes as its canvas, and the
 * parameters every call passes one (`withPassedParameters`).
 */
function engineCreationCanvases(program: IrProgram): Set<IrLocal> {
    const locals = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "createEngine"
            )
                return;
            const [canvas] = expression.arguments;
            const read = canvas && !canvas.spread && unview(canvas.value);
            if (read && read.kind === "local" && !read.local.reassigned)
                locals.add(read.local);
        });
    return withPassedParameters(program, locals);
}

/**
 * A call of a scene helper that draws a canvas and returns its data URL
 * (`createFenceTextureUrl()`), every argument a value generation knows:
 * the string the helper returns, which generation runs in the capture
 * browser, so the helper's
 * canvas code never runs. Whether one was folded.
 */
function foldBrowserGeneratedStrings(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const symbols = new CompilerSymbols(checker);
    let folded = false;
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "function" ||
                !ts.isCallExpression(expression.node) ||
                expression.arguments.some((each) => each.spread)
            )
                return undefined;
            const operands = new Map(
                expression.arguments.map((each) => [
                    each.value.node,
                    each.value,
                ]),
            );
            const value = browserGeneratedString(
                checker,
                expression.node,
                (argument) => {
                    const operand = operands.get(argument);
                    const known = operand && generationValue(operand);
                    return isGenerationScalar(known) ? known : undefined;
                },
                (template) => symbols.pinnedWgslTemplate(template),
            );
            if (value === undefined) return undefined;
            folded = true;
            return {
                node: expression.node,
                type: expression.type,
                kind: "constant",
                value,
            };
        });
    return folded;
}

/**
 * The presentation host of a program reaching the engine without creating
 * one, which draws its primary canvas through a 2D context
 * (`canvasContextIds`): an engine `createEngine()` makes first in the entry, on
 * which its animation manager runs and whose document holds the canvas,
 * and which `startEngine` starts last. Undefined for a program drawing no
 * canvas.
 */
function hostPresentation(
    program: IrProgram,
    canvas: IrPrimaryCanvasContext,
): IrLocal | undefined {
    if (canvasContextIds(canvas).size === 0) return undefined;
    const node = canvas.sourceFile;
    const ids = primaryCanvasIds(canvas);
    if (ids.size !== 1)
        refuse(
            node,
            `The native primary canvas carries one id; this program looks it up by ${[...ids].map((id) => JSON.stringify(id)).join(", ")}.`,
        );
    const type =
        pinnedInterfaceType(canvas.program, canvas.checker, "EngineContext") ??
        refuse(node, "The pinned typings declare no EngineContext.");
    const entry = program.entry;
    const local: IrLocal = {
        id: freshLocalId(program),
        name: "presentation_host",
        type,
        declaration: node,
        function: entry,
        captured: false,
        reassigned: false,
    };
    entry.locals.push(local);
    const operation = (
        name: string,
        args: readonly IrExpression[],
        result: ts.Type,
    ): IrExpression => pinnedOperationCall(node, result, name, args);
    entry.body.statements.unshift({
        kind: "declare",
        local,
        // Its canvas is the PAL surface (`withoutSurface`).
        initializer: operation(
            "createEngine",
            [
                {
                    kind: "constant",
                    value: undefined,
                    node,
                    type: canvas.checker.getUndefinedType(),
                },
            ],
            type,
        ),
    });
    entry.body.statements.push({
        kind: "expression",
        value: operation(
            "startEngine",
            [{ kind: "local", local, node, type }],
            canvas.checker.getVoidType(),
        ),
    });
    return local;
}

/**
 * The options an IR compile resolves: its entry's (`entryOptions`), its
 * host page, and whether the program reads its location at run time
 * (`runtimeLocationSearch`: it navigates, `withRuntimeLocation`).
 */
export type IrEntryOptions = EntryOptions &
    Pick<ResolvedCompileOptions, "hostPage" | "runtimeLocationSearch">;

/**
 * The locals never reassigned whose every read leaves their value as it is:
 * an element read's object, a `length` read's, an engine operation's
 * argument. What run order bound to one (an array literal's elements) is
 * what each read sees; any other read (a method call, an element store, a
 * call of a program function, an alias) may change it.
 */
const unchangedLocals = new WeakSet<IrLocal>();
/** Whether every read of a local leaves its value as it is (`unchangedLocals`). */
export function unchangedLocal(local: IrLocal): boolean {
    return unchangedLocals.has(local);
}
/**
 * Per program, the property names no store, `delete` or `Object.assign`
 * writes (`unwritten`), a store through an engine object aside (its
 * engine's, no object literal's): what run order bound to such a field of an object
 * literal is what each read of it sees; and those of them every read of
 * which also leaves the value as it is (`unchanged`, `unchangedLocals`'
 * reads), which an array literal held there needs.
 */
const programFields = new WeakMap<
    IrProgram,
    {
        /** Undefined where an `Object.assign` may write any name. */
        readonly written: ReadonlySet<string> | undefined;
        /** The names a read of which may change the value. */
        readonly changing: ReadonlySet<string>;
        readonly stores: readonly LiteralStore[];
        /** What the stores give each field an object literal makes, by its name. */
        readonly storedValues: (name: string) => StoredValues;
    }
>();
/**
 * Whether a store's object is an engine object by its own type, no view
 * of another value (`x as unknown as Mesh`): its field is the engine's,
 * which no object literal holds.
 */
function engineObjectStore(object: IrExpression): boolean {
    return (
        object.kind !== "view" && engineHandleKind(object.type) !== undefined
    );
}

/**
 * Whether evaluating the expression itself, once its operands are, leaves
 * every object of the program as it is: one without effects, a store to a
 * local or an engine object, or an engine operation or a library call that
 * writes none of its arguments and is given no function to call; none that
 * runs code of the program where it is read (`runsUnwritten`).
 */
export function leavesObjects(
    expression: IrExpression,
    reads: AccessorReads,
): boolean {
    if (runsUnwritten(expression, unwritten)) return false;
    if (!hasOwnEffect(expression, reads)) return true;
    if (expression.kind === "assign" || expression.kind === "update")
        return (
            expression.target.kind === "local" ||
            (expression.target.kind === "property" &&
                engineObjectStore(expression.target.object))
        );
    if (expression.kind !== "call") return false;
    const operation = engineOperation(engineCallName(expression) ?? "");
    const library =
        expression.callee.kind === "intrinsic" ? expression.callee.name : "";
    return (
        (operation
            ? !operation.parameters.some(
                  (parameter) =>
                      parameter.kind === "bag" && parameter.writesFields,
              )
            : LIBRARY_CALL_FACTS.get(library)?.arguments === "reads" ||
              CONTAINER_METHOD_FACTS.get(library)?.receiver === "reads") &&
        !expression.arguments.some(
            ({ value }) =>
                value.kind === "closure" ||
                value.type.getCallSignatures().length > 0,
        )
    );
}

/** Whether a statement itself, once its expressions are evaluated, leaves every object of the program as it is: a loop over what is no list steps an iterator, which may be the program's. */
export function stepsNoIterator(statement: IrStatement): boolean {
    return (
        statement.kind !== "for-of" ||
        !unwritten.iterators ||
        isArrayOrTupleType(statement.iterable.type)
    );
}

/** A possible in-place write. An indexed store or a mutating call may have no single known name. */
interface LiteralStore {
    readonly object: IrExpression;
    readonly name: string | undefined;
    /** What it stores, where one expression says it. */
    readonly value: IrExpression | undefined;
}

/** What the program's stores give a field of one name, whatever object holds it. */
export interface StoredValues {
    /** Each store's value, undefined for one that says no single value. */
    readonly values: readonly (IrExpression | undefined)[];
    /** Whether a store gives a constant, or no single value: no engine object is what they all give. */
    readonly mixed: boolean;
}

const NOTHING_STORED: StoredValues = { values: [], mixed: false };

/** The values the stores give each name, one reading of the stores for them all: those of the name, then those of a name only the run time knows. */
function storedValuesByName(
    stores: readonly LiteralStore[],
): (name: string) => StoredValues {
    const named = new Map<string | undefined, (IrExpression | undefined)[]>();
    for (const { object, name, value } of stores) {
        if (engineObjectStore(object)) continue;
        const values = named.get(name);
        if (values) values.push(value);
        else named.set(name, [value]);
    }
    const byName = new Map<string, StoredValues>();
    return (name) => {
        let stored = byName.get(name);
        if (!stored) {
            const values = [name, undefined].flatMap(
                (each) => named.get(each) ?? [],
            );
            stored = {
                values,
                mixed: values.some(
                    (value) => !value || unview(value).kind === "constant",
                ),
            };
            byName.set(name, stored);
        }
        return stored;
    };
}

function analyzedFields(program: IrProgram) {
    const fields = programFields.get(program);
    if (!fields) throw new Error("Missing program field analysis.");
    return fields;
}

export function literalStores(program: IrProgram): readonly LiteralStore[] {
    return analyzedFields(program).stores;
}

/** Whether nothing writes a property named `name` (`programFields`). */
export function unwrittenField(program: IrProgram, name: string): boolean {
    const written = programFields.get(program)?.written;
    return written !== undefined && !written.has(name);
}
/** Each class's fields its constructor alone writes (`constructorField`). */
const constructorFields = new WeakMap<
    IrProgram,
    ReadonlyMap<IrClass, ReadonlySet<string>>
>();
/**
 * Whether the program writes a property named `name` only where `owner`'s
 * constructor stores it on its instance, a statement of its body itself
 * (`this.name = value`): what each read of the field on an instance sees
 * once the constructor has run.
 */
export function constructorField(
    program: IrProgram,
    owner: IrClass,
    name: string,
): boolean {
    let fields = constructorFields.get(program);
    if (!fields) {
        const own = new Map<IrClass, Set<string>>();
        const stores = new Set<IrExpression>();
        for (const fn of program.functions) {
            const cls = fn.owner;
            if (!cls || cls.construct !== fn) continue;
            for (const statement of fn.body.statements) {
                const store =
                    statement.kind === "expression"
                        ? statement.value
                        : undefined;
                if (
                    store?.kind === "assign" &&
                    store.operator === undefined &&
                    store.target.kind === "property" &&
                    store.target.object.kind === "this"
                ) {
                    stores.add(store);
                    own.set(
                        cls,
                        (own.get(cls) ?? new Set()).add(store.target.name),
                    );
                }
            }
        }
        // A name written anywhere else, on any object but an engine object
        // (which no program instance is), is no constructor's.
        const elsewhere = new Set<string>();
        let assignsAny = false;
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                if (
                    (expression.kind === "assign" ||
                        expression.kind === "delete" ||
                        expression.kind === "update") &&
                    expression.target.kind === "property" &&
                    !stores.has(expression) &&
                    engineHandleKind(expression.target.object.type) ===
                        undefined
                )
                    elsewhere.add(expression.target.name);
                for (const { name } of libraryStores(expression)?.stores ?? [])
                    if (name === undefined) assignsAny = true;
                    else elsewhere.add(name);
            });
        fields = new Map(
            [...own].map(([cls, names]) => [
                cls,
                new Set(
                    assignsAny
                        ? []
                        : [...names].filter((each) => !elsewhere.has(each)),
                ),
            ]),
        );
        constructorFields.set(program, fields);
    }
    return fields.get(owner)?.has(name) === true;
}
/** Whether nothing writes a property named `name` and every read of one leaves it as it is (`programFields`). */
export function unchangedField(program: IrProgram, name: string): boolean {
    return (
        unwrittenField(program, name) &&
        programFields.get(program)?.changing.has(name) === false
    );
}
const loopIterables = new WeakMap<IrLocal, IrExpression>();
/**
 * The list each local taking its elements in turn iterates: a `for...of`
 * local's, a `forEach` or `map` callback's element (`unchangedElements`).
 */
const iteratedLists = new WeakMap<IrLocal, IrExpression>();
/** What a `for...of` local the program never reassigns takes each value of (`loopIterables`). */
export function loopIterable(local: IrLocal): IrExpression | undefined {
    return loopIterables.get(local);
}
/** The pin's `wgsl` tag, through the package entry or its own module (`pinnedApiName`). */
const PINNED_WGSL_TAG = `${PINNED_PACKAGE}#wgsl`;

/**
 * What each call site gives a parameter of a function the program only
 * calls directly, where every call reads its argument through the parameter
 * (`passedArgument`): the argument, a defaulted parameter's default where
 * there is none or it is undefined, and both where it may be undefined. A
 * read of the parameter has their value at generation when they all have
 * the same primitive one.
 */
interface PendingParameterArguments {
    readonly checker: ts.TypeChecker;
    readonly declaration: EffectFunction;
    readonly source: ts.ParameterDeclaration;
    readonly index: number;
    readonly list: readonly IrExpression[];
}

const parameterArguments = new WeakMap<
    IrLocal,
    readonly IrExpression[] | null
>();
const pendingParameterArguments = new WeakMap<
    IrLocal,
    PendingParameterArguments
>();

/** Resolves a parameter's call-site arguments lazily on first read. */
function getParameterArguments(
    local: IrLocal,
): readonly IrExpression[] | undefined {
    const cached = parameterArguments.get(local);
    if (cached !== undefined) return cached ?? undefined;
    const pending = pendingParameterArguments.get(local);
    if (!pending) return undefined;
    const { checker, declaration, source, index, list } = pending;
    const passed: IrExpression[] = [];
    for (const call of list) {
        if (
            call.kind !== "call" ||
            !ts.isCallExpression(call.node) ||
            !call.arguments.slice(0, index + 1).every((each) => !each.spread)
        ) {
            parameterArguments.set(local, null);
            return undefined;
        }
        if (call.arguments[index]) {
            if (!passedArgument(checker, call.node, declaration, source)) {
                parameterArguments.set(local, null);
                return undefined;
            }
            passed.push(call.arguments[index].value);
        } else if (source.questionToken) {
            passed.push({
                node: call.node,
                type: checker.getUndefinedType(),
                kind: "constant",
                value: undefined,
            });
        } else {
            parameterArguments.set(local, null);
            return undefined;
        }
    }
    parameterArguments.set(local, passed);
    return passed;
}

/** The locals `generationValue` is reading through, so a cycle is unknown. */
const readingLocals = new Set<IrLocal>();
/**
 * The locals the engine reach's walk of one path holds: a loop's counter
 * at its iteration's value, a followed function's parameter at the
 * primitive its argument has on that path, or at the literal its argument
 * is, which `literalOf` reads where no read changes it.
 */
type PathValue =
    { readonly value: GenerationValue } | { readonly literal: IrExpression };
const pathValues = new Map<IrLocal, PathValue>();
const expressionPathValues = new Map<IrExpression, GenerationValue>();

/**
 * What the walk of the current path holds a local at (`pathValues`), or a
 * local never reassigned declared as an alias of one, which holds the same.
 */
function pathHeld(local: IrLocal): PathValue | undefined {
    const held = pathValues.get(local);
    if (held || local.reassigned) return held;
    const initializer = localInitializer(local);
    const alias = initializer && unview(initializer);
    return alias?.kind === "local" ? pathHeld(alias.local) : undefined;
}

/** The literal the walk of the current path holds a parameter at (`pathValues`). */
export function literalBound(local: IrLocal): IrExpression | undefined {
    const held = pathValues.get(local);
    return held && "literal" in held ? held.literal : undefined;
}

/** Whether the walk of the current path holds `local` at a value or a literal (`withPathValues`). */
export function holdsPathValue(local: IrLocal): boolean {
    return pathValues.has(local);
}

/**
 * Runs `run` with no local at a path's value: what the engine reach does
 * once for every path (out of run order) knows none of them.
 */
export function withoutPathValues<T>(run: () => T): T {
    const saved = [...pathValues];
    const savedExprs = [...expressionPathValues];
    pathValues.clear();
    expressionPathValues.clear();
    try {
        return run();
    } finally {
        for (const [local, value] of saved) pathValues.set(local, value);
        for (const [expr, value] of savedExprs)
            expressionPathValues.set(expr, value);
    }
}

/**
 * Runs `run` with generation reading each local of `bound` at its value,
 * and each of `literals` at the literal its argument is (`pathValues`).
 */
export function hasPathValues(): boolean {
    return pathValues.size > 0 || expressionPathValues.size > 0;
}

export function withPathValues<T>(
    bound: ReadonlyMap<IrLocal, GenerationValue>,
    run: () => T,
    literals: ReadonlyMap<IrLocal, IrExpression> = new Map(),
    expressions: ReadonlyMap<IrExpression, GenerationValue> = new Map(),
): T {
    const held = [
        ...[...bound].map(([local, value]) => [local, { value }] as const),
        ...[...literals].map(
            ([local, literal]) => [local, { literal }] as const,
        ),
    ];
    const outer = held.map(
        ([local]) => [local, pathValues.get(local)] as const,
    );
    const outerExprs = [...expressions].map(
        ([expr]) =>
            [
                expr,
                expressionPathValues.has(expr),
                expressionPathValues.get(expr),
            ] as const,
    );
    for (const [local, value] of held) pathValues.set(local, value);
    for (const [expr, value] of expressions)
        expressionPathValues.set(expr, value);
    try {
        return run();
    } finally {
        for (const [local, value] of outer)
            if (value) pathValues.set(local, value);
            else pathValues.delete(local);
        for (const [expr, had, value] of outerExprs)
            if (had) expressionPathValues.set(expr, value);
            else expressionPathValues.delete(expr);
    }
}
/**
 * The locals never reassigned that hold an array or object literal no read
 * changes (`literalOf`): every read reads a property of the local or of
 * one of its elements, is an engine operation's argument (which leaves it
 * as it is, `unchangedLocals`), or hands the local or an element to a
 * local of the same kind (a parameter it is passed to, a local an element
 * initializes).
 * No store, method call, spread or alias reaches the literal, so a
 * primitive field of it, or of an element literal of it, keeps its value.
 */
let readOnlyLiterals = new WeakSet<IrLocal>();
/**
 * The read-only literals (`readOnlyLiterals`) an engine operation or object is
 * given, or a local that takes them gives one: what the engine keeps or
 * writes of them, the stores of the program tell (`LiteralAliases`).
 */
let givenLiterals = new WeakSet<IrLocal>();
/**
 * The locals whose literal the program changes in place: a store, update
 * or delete through it, or a call of an array method that changes its
 * receiver (`mutatingArrayMethods`).
 */
let changedLiterals = new WeakSet<IrLocal>();

/** The program's literals and the stores that reach them, read when first asked for (`recordLocalInitializers`). */
let literalWrites: () => LiteralAliases = () => {
    throw new Error("Missing literal alias analysis.");
};

/** Runs a compilation, whose program and checker nothing keeps for its literals once it ends. */
export function withLiteralWrites<T>(compile: () => T): T {
    const outer = literalWrites;
    try {
        return compile();
    } finally {
        literalWrites = outer;
    }
}

/**
 * Whether the run reads of the literal a local holds from its start what
 * generation does: `value`, the whole of it or what the names of `path` read
 * of it. A primitive, a decoded document (which no run reads, so none
 * changes), a literal of primitives, or of records of them, no read of the
 * local changes (`readOnlyLiterals`) and the engine is not given, or one no store of the
 * program can reach (`LiteralAliases`).
 */
export function readsAsDeclared(
    local: IrLocal,
    value: GenerationValue,
    ...path: readonly string[]
): boolean {
    return !changesDeclared(local, value, path);
}

/**
 * What the run still reads of `value`, which a local holds from its start:
 * all of it (`readsAsDeclared`), or the members of a record that no store
 * changes, as a partial record. A property its type names that a record
 * known whole lacks is one of them: it reads undefined.
 */
export function declaredPart(
    local: IrLocal,
    value: GenerationValue,
    checker: ts.TypeChecker,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const partAt = (
        held: GenerationValue,
        type: ts.Type | undefined,
        path: readonly string[],
    ): GenerationValue | typeof UNKNOWN_AT_GENERATION => {
        if (!changesDeclared(local, held, path, value)) return held;
        if (!isGenerationRecord(held)) return UNKNOWN_AT_GENERATION;
        const lacks = isPartialRecord(held)
            ? []
            : ((type && closedPropertyNames(checker, type)) ?? []).filter(
                  (name) => !Object.hasOwn(held, name),
              );
        const part: Record<string, GenerationValue> = {};
        for (const name of [...Object.keys(held), ...lacks]) {
            // Another object may be there: not even its presence is known.
            if (changesDeclared(local, undefined, [...path, name], value))
                continue;
            const property =
                type && checker.getNonNullableType(type).getProperty(name);
            const kept = partAt(
                held[name],
                property && checker.getTypeOfSymbol(property),
                [...path, name],
            );
            if (kept !== UNKNOWN_AT_GENERATION) part[name] = kept;
        }
        return markPartialRecord(madeAs(held, part));
    };
    return partAt(value, local.type, []);
}

/** Whether the run may change what `readsAsDeclared` reads, of `whole` where generation knows the literal. */
function changesDeclared(
    local: IrLocal,
    value: GenerationValue,
    path: readonly string[],
    whole = path.length === 0 ? value : undefined,
): boolean {
    const nested = typeof value === "object" && value !== null;
    if (path.length === 0 && !nested) return false;
    if (nested && documentObjects.has(value)) return false;
    if (
        isOnlyRead(local) &&
        (path.length === 0
            ? holdsFields(value) ||
              (isGenerationList(value) &&
                  value.every((each) => holdsFields(each)) &&
                  writesElements(local))
            : path.length === 1 && !nested)
    )
        return false;
    return literalWrites().changes(local, value, path, whole);
}

/** Whether a value generation knows is a primitive, or an array or a record of primitives. */
function holdsFields(value: GenerationValue): boolean {
    return (
        typeof value !== "object" ||
        value === null ||
        Object.values(value).every(
            (field) => typeof field !== "object" || field === null,
        )
    );
}

/** Whether a local's array literal writes each of its objects in place: one a local holds there has another name (`literalOf`). */
function writesElements(local: IrLocal): boolean {
    const initializer = localInitializer(local);
    const array = initializer && unview(initializer);
    return (
        array?.kind === "array" &&
        array.elements.every(
            ({ spread, value }) =>
                !spread &&
                (holdsPrimitives(value.type) ||
                    ["object", "array"].includes(unview(value).kind)),
        )
    );
}

/** Whether the array literal a local holds from its start keeps its elements: `readsAsDeclared` of a list whose elements only the run knows. */
export function keepsDeclaredElements(local: IrLocal): boolean {
    return isOnlyRead(local) || !literalWrites().changesOwn(local);
}

/**
 * The locals never reassigned whose literal no read hands out and no store
 * goes through: each reads a primitive of it, at any depth, or copies it
 * (`COPYING_CALLS`).
 */
let privateLiterals = new WeakSet<IrLocal>();

/** The library functions that read an argument whole and keep none of it. */
const COPYING_CALLS: ReadonlySet<string> = new Set([
    "structuredClone",
    "JSON.stringify",
]);

/** The locals never reassigned, by the name declaring each (`recordLocalInitializers`). */
const declaredLocals = new WeakMap<ts.Node, IrLocal>();

/**
 * Whether a store of the program may change the array or record the constant
 * `name` declares holds from its start: one `readsAsDeclared` answers for
 * where generation knows the whole, else one a store reaches at any depth
 * (`LiteralAliases.changesAny`).
 */
export function constantWritten(name: ts.Node): boolean | "not finite" {
    const local = declaredLocals.get(name);
    const initializer = local && localInitializer(local);
    if (!local || !initializer || privateLiterals.has(local)) return false;
    const value = generationValue(initializer);
    return value === UNKNOWN_AT_GENERATION
        ? literalWrites().changesAny(local)
        : !readsAsDeclared(local, value);
}

/** Whether no read changes the array or object a local holds and the engine is not given it. */
const isOnlyRead = (local: IrLocal): boolean =>
    readOnlyLiterals.has(local) && !givenLiterals.has(local);

/** Whether no read changes the array or object a local holds (`readOnlyLiterals`), nor what the engine does with it. */
export function isReadOnlyLiteral(local: IrLocal): boolean {
    if (!readOnlyLiterals.has(local)) return false;
    if (!givenLiterals.has(local)) return true;
    const declared = literalBound(local) ?? recordInitializer(local);
    const shape = declared && literalShape(declared);
    return typeof shape === "object"
        ? !literalWrites().changes(local, shape, [])
        : !literalWrites().changesOwn(local);
}

/** Whether an engine object given the literal a local holds from its start copies what the literal writes (`changesApart`). */
export function givesDeclared(local: IrLocal): boolean {
    return (
        isReadOnlyLiteral(local) ||
        (readOnlyLiterals.has(local) && !literalWrites().changesApart(local))
    );
}

/** The arrays and records a literal writes, at any depth, 0 for each other value. */
function literalShape(expression: IrExpression | undefined): object | 0 {
    if (!expression) return 0;
    const literal = unview(expression);
    const frozen = frozenArgument(literal);
    if (frozen) return literalShape(frozen);
    if (literal.kind === "array")
        return literal.elements.map(({ value }) => literalShape(value));
    if (literal.kind === "object")
        return Object.fromEntries(
            literal.layout.fields.map(({ name }, index) => [
                name,
                literalShape(literal.fields[index]),
            ]),
        );
    return 0;
}

/** Whether the program mutates the array or object a local holds in place (`changedLiterals`). */
export function isChangedLiteral(local: IrLocal): boolean {
    return changedLiterals.has(local);
}

/**
 * A local's value from the expression it holds from its start (its
 * initializer, or the literal a followed call passes it), where its reads
 * read that (`readsAsDeclared`).
 */
function readOnlyValue(
    local: IrLocal,
    source: IrExpression,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (readingLocals.has(local)) return UNKNOWN_AT_GENERATION;
    readingLocals.add(local);
    try {
        const value = generationValue(source);
        return value === UNKNOWN_AT_GENERATION ||
            !changesDeclared(local, value, [])
            ? value
            : UNKNOWN_AT_GENERATION;
    } finally {
        readingLocals.delete(local);
    }
}

/**
 * The array or object literal an expression is at generation, where no
 * read changes it (`readOnlyLiterals`): the literal itself, a read-only
 * local's (its initializer, or the argument its parameter is passed), or
 * the element literal at an index generation knows of one of those.
 */
export function literalOf(
    expression: IrExpression,
): (IrExpression & { kind: "array" | "object" }) | undefined {
    const read = unview(expression);
    if (read.kind === "array" || read.kind === "object") return read;
    const frozen = frozenArgument(read);
    if (frozen) return literalOf(frozen);
    if (read.kind === "local") {
        if (!isReadOnlyLiteral(read.local) || readingLocals.has(read.local))
            return undefined;
        const source =
            literalBound(read.local) ?? recordInitializer(read.local);
        if (!source) return undefined;
        readingLocals.add(read.local);
        try {
            return literalOf(source);
        } finally {
            readingLocals.delete(read.local);
        }
    }
    if (read.kind !== "element") return undefined;
    // Only an element written as a literal: a local held there aliases it.
    const element = literalElement(read);
    const value = element && unview(element);
    return value?.kind === "array" || value?.kind === "object"
        ? value
        : undefined;
}

/**
 * `list.forEach(callback)` or `list.map(callback)`, a static iteration's
 * call (`staticIterationCall`) whose callback is a function literal
 * declaring its element, and at most its index, neither reassigned: the
 * list and the local taking each element. Undefined for another expression.
 */
function iterationElementTaker(
    expression: IrExpression,
    method: "forEach" | "map" | "find",
): { readonly receiver: IrExpression; readonly element: IrLocal } | undefined {
    if (
        expression.kind !== "call" ||
        expression.callee.kind !== "intrinsic" ||
        expression.callee.name !== `Array.prototype.${method}` ||
        expression.callee.optional ||
        !expression.callee.receiver ||
        !ts.isCallExpression(expression.node)
    )
        return undefined;
    const [argument] = expression.arguments;
    const callback = argument && unview(argument.value);
    if (method === "find") {
        if (
            expression.arguments.length !== 1 ||
            argument?.spread ||
            callback?.kind !== "closure"
        )
            return undefined;
        const [element] = callback.function.parameters;
        if (!element || element.rest) return undefined;
        return { receiver: expression.callee.receiver, element: element.local };
    }
    const iteration = staticIterationCall(expression.node, method);
    if (
        !iteration ||
        "refusal" in iteration ||
        callback?.kind !== "closure" ||
        callback.function.declaration !== iteration.local
    )
        return undefined;
    const parameters = callback.function.parameters;
    const [element] = parameters;
    return element &&
        parameters.length <= 2 &&
        parameters.every(
            (parameter) =>
                !parameter.rest &&
                !parameter.initializer &&
                !parameter.local.reassigned,
        )
        ? { receiver: expression.callee.receiver, element: element.local }
        : undefined;
}

/** The elements of the read-only array literal an expression is (`literalOf`), where it spreads none. */
function literalElements(
    expression: IrExpression,
): readonly IrExpression[] | undefined {
    const array = literalOf(expression);
    return array?.kind === "array" &&
        !array.elements.some((element) => element.spread)
        ? array.elements.map((element) => element.value)
        : undefined;
}

/** The element expression an element read of a read-only array literal (`literalOf`) reads, at an index generation knows. */
function literalElement(
    read: IrExpression & { kind: "element" },
): IrExpression | undefined {
    const array = literalOf(read.object);
    const index = generationValue(read.index);
    if (
        array?.kind !== "array" ||
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        array.elements.slice(0, index + 1).some((element) => element.spread)
    )
        return undefined;
    return array.elements[index]?.value;
}

/** The list a local takes each element of in turn (`iteratedLists`): a `for...of` local's, a `forEach` or `map` callback's element. */
export function iteratedList(local: IrLocal): IrExpression | undefined {
    return iteratedLists.get(local);
}

/**
 * Whether a local holds an array literal whose elements an element read
 * cannot change: primitives generation knows, or object literals of them
 * none of whose fields a store of the program names (`written`, every
 * field name the program stores; undefined where one may store any). Its
 * initializer, what every call site passes a parameter
 * (`parameterArguments`), or each element of the array literal a local
 * iterating one takes (`iteratedLists`).
 */
function unchangedElements(
    local: IrLocal,
    written: ReadonlySet<string> | undefined,
    seen = new Set<IrLocal>(),
): boolean {
    const passed = getParameterArguments(local);
    const iterated = iteratedLists.get(local);
    const list = iterated && unview(iterated);
    const literal =
        list?.kind === "local" ? recordInitializer(list.local) : list;
    const listed = literal && unview(literal);
    const sources = iterated
        ? listed?.kind === "array" &&
          !listed.elements.some((element) => element.spread)
            ? listed.elements.map((element) => element.value)
            : [undefined]
        : passed && passed.length > 0
          ? passed
          : [recordInitializer(local)];
    seen.add(local);
    const primitive = (value: IrExpression): boolean => {
        const known = generationValue(value);
        return (
            known !== UNKNOWN_AT_GENERATION &&
            (typeof known !== "object" || known === null)
        );
    };
    return sources.every((source) => {
        const array = source && unview(source);
        if (array?.kind === "local")
            return (
                !seen.has(array.local) &&
                unchangedElements(array.local, written, new Set(seen))
            );
        return (
            array?.kind === "array" &&
            array.elements.every((element) => {
                if (element.spread) return false;
                const record = unview(element.value);
                return record.kind === "object"
                    ? written !== undefined &&
                          record.layout.fields.every(
                              (field, index) =>
                                  !written.has(field.name) &&
                                  record.fields[index] !== undefined &&
                                  primitive(record.fields[index]),
                          )
                    : primitive(element.value) ||
                          isFunctionType(element.value.type);
            })
        );
    });
}

/** Whether every value of a type is a number, a string, a boolean, null or undefined. */
export function holdsPrimitives(type: ts.Type): boolean {
    return holdsOnly(type, [
        "number",
        "string",
        "boolean",
        "null",
        "undefined",
    ]);
}

/**
 * Whether a type is a function's alone (a callback's): its value, held
 * whole, aliases no literal's data.
 */
function isFunctionType(type: ts.Type): boolean {
    return (
        type.getCallSignatures().length > 0 && type.getProperties().length === 0
    );
}

/**
 * A primitive a read-only literal holds (`literalOf`): an array's
 * `length`, an object's field, undefined for a field it lacks that no
 * object has (`Object.prototype`'s); unknown for a field that holds an
 * object, which the literal does not keep from change.
 */
function literalProperty(
    literal: IrExpression & { kind: "array" | "object" },
    name: string,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (literal.kind === "array")
        return name === "length" &&
            literal.elements.every((element) => !element.spread)
            ? literal.elements.length
            : UNKNOWN_AT_GENERATION;
    const index = literal.layout.fields.findIndex(
        (field) => field.name === name,
    );
    if (index < 0)
        return name in Object.prototype ? UNKNOWN_AT_GENERATION : undefined;
    const field = literal.fields[index];
    const value = field ? generationValue(field) : UNKNOWN_AT_GENERATION;
    return typeof value === "object" && value !== null
        ? UNKNOWN_AT_GENERATION
        : value;
}

/**
 * The expression a read of a read-only literal (`literalOf`) reads: an
 * object literal's field, or an array literal's element at an index
 * generation knows (`literalElement`). Undefined for another read.
 */
export function literalRead(
    expression: IrExpression,
): IrExpression | undefined {
    const read = unview(expression);
    if (read.kind === "element") return literalElement(read);
    if (read.kind !== "property") return undefined;
    const literal = literalOf(read.object);
    if (literal?.kind !== "object") return undefined;
    const index = literal.layout.fields.findIndex(
        (field) => field.name === read.name,
    );
    return index < 0 ? undefined : literal.fields[index];
}

/** Record a call and, for case splitting, the function whose body or default contains it. */
function recordCallSite<T extends IrFunction | IrLocal>(
    calls: Map<T, IrExpression[]>,
    target: T,
    expression: IrExpression,
    caller: IrFunction,
    owners?: Map<IrExpression, IrFunction>,
): void {
    const list = calls.get(target);
    if (list) list.push(expression);
    else calls.set(target, [expression]);
    owners?.set(expression, caller);
}

/** Finds the calls of some of a program's functions, as a walk of each of them goes on. */
interface CallIndexer {
    readonly expression: (value: IrExpression, caller: IrFunction) => void;
    readonly statement: (value: IrStatement) => void;
    readonly found: () => Map<IrFunction, IrExpression[]>;
}

/** What a walk of a function visits. */
interface FunctionWalk {
    readonly expressions: readonly IrExpression[];
    readonly statements: readonly IrStatement[];
}

/**
 * The walks a pass keeps to index the calls again after each of its
 * rewrites: it deletes those of the functions it rewrote.
 */
export type KeptWalks = Map<IrFunction, FunctionWalk>;

function walkOf(fn: IrFunction): FunctionWalk {
    const expressions: IrExpression[] = [];
    const statements: IrStatement[] = [];
    walkFunction(
        fn,
        (expression) => void expressions.push(expression),
        (statement) => void statements.push(statement),
    );
    return { expressions, statements };
}

/** What each indexer finds in one walk of the program. */
function indexedCalls(
    program: IrProgram,
    indexers: readonly CallIndexer[],
    kept?: KeptWalks,
): Map<IrFunction, IrExpression[]>[] {
    for (const fn of program.functions) {
        const expression = (value: IrExpression): void => {
            for (const each of indexers) each.expression(value, fn);
        };
        const statement = (value: IrStatement): void => {
            for (const each of indexers) each.statement(value);
        };
        if (kept) {
            const walk = memo(kept, fn, () => walkOf(fn));
            walk.expressions.forEach(expression);
            walk.statements.forEach(statement);
        } else walkFunction(fn, expression, statement);
    }
    return indexers.map((each) => each.found());
}

/** What `directCalls` and `localCalledFunctions` find, in one walk. */
export function callSites(
    program: IrProgram,
    owners?: Map<IrExpression, IrFunction>,
    kept?: KeptWalks,
): {
    readonly direct: Map<IrFunction, IrExpression[]>;
    readonly local: Map<IrFunction, IrExpression[]>;
} {
    const [direct, local] = indexedCalls(
        program,
        [directCallIndexer(program, owners), localCallIndexer(owners)],
        kept,
    );
    return { direct: direct!, local: local! };
}

/**
 * The functions a local never reassigned is declared with, every read of
 * the local a call of it (`const plane = (...) => ...; plane(a);`): their
 * calls are all direct, as a declared function's. Each with its calls.
 */
export const localCalledFunctions = (
    program: IrProgram,
    owners?: Map<IrExpression, IrFunction>,
): Map<IrFunction, IrExpression[]> =>
    indexedCalls(program, [localCallIndexer(owners)])[0]!;

function localCallIndexer(owners?: Map<IrExpression, IrFunction>): CallIndexer {
    const reads = new Map<IrLocal, number>();
    const calls = new Map<IrLocal, IrExpression[]>();
    const declared = new Map<IrLocal, IrFunction>();
    return {
        expression: (expression, fn) => {
            if (expression.kind === "local")
                reads.set(
                    expression.local,
                    (reads.get(expression.local) ?? 0) + 1,
                );
            const callee =
                expression.kind === "call" && expression.callee.kind === "value"
                    ? unview(expression.callee.value)
                    : undefined;
            if (callee?.kind === "local")
                recordCallSite(calls, callee.local, expression, fn, owners);
        },
        statement: (statement) => {
            const initializer =
                statement.kind === "declare" && statement.initializer
                    ? unview(statement.initializer)
                    : undefined;
            if (
                statement.kind === "declare" &&
                !statement.local.reassigned &&
                initializer?.kind === "closure"
            )
                declared.set(statement.local, initializer.function);
        },
        found: () => {
            const called = new Map<IrFunction, IrExpression[]>();
            for (const [local, fn] of declared) {
                const sites = calls.get(local) ?? [];
                if (reads.get(local) === sites.length) called.set(fn, sites);
            }
            return called;
        },
    };
}

/**
 * The call sites of each function the program only calls directly, never
 * taking it as a value. A static method's definition, the class's static
 * local declared with it where the class is declared, takes no value where
 * nothing reads that local or writes it, and its class held as a value does
 * not give it (`StaticAccess`): `C.m()` calls the function itself.
 */
export const directCalls = (
    program: IrProgram,
    owners?: Map<IrExpression, IrFunction>,
): Map<IrFunction, IrExpression[]> =>
    indexedCalls(program, [directCallIndexer(program, owners)])[0]!;

function directCallIndexer(
    program: IrProgram,
    owners?: Map<IrExpression, IrFunction>,
): CallIndexer {
    const calls = new Map<IrFunction, IrExpression[]>();
    const closures: (IrExpression & { kind: "closure" })[] = [];
    const statics = new Set(
        program.classes.flatMap((each) => [...each.statics.values()]),
    );
    const access = new StaticAccess(program);
    const definitions = new Map<IrExpression, IrLocal>();
    const readStatics = new Set<IrLocal>();
    return {
        expression: (expression, fn) => {
            access.visit(expression);
            if (expression.kind === "closure") closures.push(expression);
            else if (
                expression.kind === "local" &&
                statics.has(expression.local)
            )
                readStatics.add(expression.local);
            else if (
                expression.kind === "call" &&
                expression.callee.kind === "function"
            ) {
                recordCallSite(
                    calls,
                    expression.callee.function,
                    expression,
                    fn,
                    owners,
                );
            }
        },
        statement: (statement) => {
            const initializer =
                statement.kind === "declare"
                    ? statement.initializer
                    : undefined;
            if (
                statement.kind === "declare" &&
                initializer?.kind === "closure" &&
                statics.has(statement.local) &&
                !statement.local.reassigned
            )
                definitions.set(initializer, statement.local);
        },
        found: () => {
            const given = access.given();
            for (const closure of closures) {
                const local = definitions.get(closure);
                if (!local || readStatics.has(local) || given.has(local))
                    calls.delete(closure.function);
            }
            return calls;
        },
    };
}

function recordParameterArguments(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    knownArgumentCache = new WeakMap();
    const { direct, local } = callSites(program);
    // A function a local holds, called only through it, as a declared one.
    for (const [fn, list] of [...direct, ...local]) {
        // What the source does with a parameter is asked of the source's own
        // function, of which a copy's is another node (`specializeGenerics`).
        const declaration = ts.getOriginalNode(fn.declaration);
        if (!isEffectFunction(declaration)) continue;
        fn.parameters.forEach((parameter, index) => {
            const source = declaration.parameters[index];
            if (!source || parameter.rest || parameter.local.reassigned) return;
            if (parameter.initializer) {
                pendingParameterArguments.delete(parameter.local);
                if (
                    list.every(
                        (call) =>
                            call.kind === "call" &&
                            ts.isCallExpression(call.node) &&
                            call.arguments
                                .slice(0, index + 1)
                                .every((each) => !each.spread),
                    )
                ) {
                    const { initializer } = parameter;
                    const resolved = list.flatMap((call) => {
                        const argument =
                            call.kind === "call"
                                ? call.arguments[index]?.value
                                : undefined;
                        if (!argument || isUndefinedConstant(argument))
                            return [initializer];
                        // One that may be undefined takes either.
                        return admitsUndefined(argument.type)
                            ? [argument, initializer]
                            : [argument];
                    });
                    if (resolved.length > 0)
                        parameterArguments.set(parameter.local, resolved);
                }
                return;
            }
            // Defer `passedArgument` (TS AST effect analysis) until a pass
            // actually queries this parameter's call-site arguments.
            parameterArguments.delete(parameter.local);
            pendingParameterArguments.set(parameter.local, {
                checker,
                declaration,
                source,
                index,
                list,
            });
            if (!parameter.local.captured) {
                const records = list.map((call) => argumentAt(call, index));
                if (records.every((record) => record && objectFields(record)))
                    passedRecords.set(
                        parameter.local,
                        records as IrExpression[],
                    );
            }
        });
    }
    recordEngineHandedArguments(program, direct);
}

/**
 * The object literals every call site passes a parameter nothing
 * reassigns and no closure captures: what reading one of its fields no
 * store changes reads (`parameterFieldFunction`).
 */
const passedRecords = new WeakMap<IrLocal, readonly IrExpression[]>();

/**
 * The arguments every call passes a parameter its function only hands to
 * engine operations (`handedToEngineOnly`), where the program calls the
 * function directly, through the locals and parameters holding it
 * (`heldClosureCalls`), or as an object literal's method
 * (`objectMethodCalls`): the operation reads what the call passes, which
 * `possibleExpressions` follows (a compute wrapper's options).
 */
const engineHandedArguments = new WeakMap<IrLocal, readonly IrExpression[]>();

function recordEngineHandedArguments(
    program: IrProgram,
    direct: ReadonlyMap<IrFunction, readonly IrExpression[]>,
): void {
    const heldIndex = buildHeldValueIndex(program, direct);
    for (const [fn, list] of [
        ...direct,
        ...heldClosureCalls(program, heldIndex),
        ...objectMethodCalls(program, direct, heldIndex),
    ]) {
        const eligible = fn.parameters.some(
            (parameter) =>
                !parameter.rest &&
                !parameter.initializer &&
                !parameter.local.reassigned,
        );
        const engineOnly = eligible
            ? engineHandedLocals(fn)
            : new Set<IrLocal>();
        fn.parameters.forEach((parameter, index) => {
            const passed =
                !parameter.rest &&
                !parameter.initializer &&
                !parameter.local.reassigned &&
                engineOnly.has(parameter.local)
                    ? list.map((call) => argumentAt(call, index))
                    : [undefined];
            if (passed.every((argument) => argument !== undefined))
                engineHandedArguments.set(parameter.local, passed);
            else engineHandedArguments.delete(parameter.local);
        });
    }
}

/**
 * The locals of `fn` whose every read in `fn` (closures within it included)
 * is an argument of a pinned engine operation's call (computed in one walk per function).
 */
function engineHandedLocals(fn: IrFunction): ReadonlySet<IrLocal> {
    const reads = new Map<IrLocal, number>();
    const handed = new Map<IrLocal, number>();
    walkFunction(fn, (expression) => {
        if (expression.kind === "local")
            reads.set(expression.local, (reads.get(expression.local) ?? 0) + 1);
        if (
            expression.kind === "call" &&
            expression.callee.kind === "intrinsic" &&
            expression.callee.name.startsWith(`${PINNED_PACKAGE}#`)
        )
            for (const argument of expression.arguments) {
                const value = unview(argument.value);
                if (!argument.spread && value.kind === "local")
                    handed.set(value.local, (handed.get(value.local) ?? 0) + 1);
            }
    });
    const result = new Set<IrLocal>();
    for (const [local, count] of reads)
        if (count > 0 && handed.get(local) === count) result.add(local);
    return result;
}

/**
 * The calls of each method of an object literal the program provably
 * never lets escape (`owner.shader(options)`): the literal held by a local
 * it initializes, or the one return of a function only called directly,
 * each call initializing a local (`objectHolders`), and the parameters it
 * is handed to (`heldValueUses`); every read of those a call of one of its
 * methods, a read of another of its fields, or handed to such a parameter,
 * and no method reading `this`. Any other use -- another argument, a
 * spread, a store, a return, `Object.values`, a computed key, `for...in`
 * -- may call a method where the program does not show, and leaves it out.
 */
function objectMethodCalls(
    program: IrProgram,
    direct: ReadonlyMap<IrFunction, readonly IrExpression[]>,
    heldIndex: HeldValueIndex,
): Map<IrFunction, IrExpression[]> {
    const calls = new Map<IrFunction, IrExpression[]>();
    const initialized = new Map<IrExpression, IrLocal>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    !statement.local.reassigned
                )
                    initialized.set(
                        unview(statement.initializer),
                        statement.local,
                    );
            },
        );
    for (const fn of program.functions)
        walkFunction(fn, (object) => {
            if (object.kind !== "object") return;
            const methods = new Map<string, IrFunction>();
            object.layout.fields.forEach((field, index) => {
                const value = unview(object.fields[index]!);
                if (
                    value.kind === "closure" &&
                    ts.isMethodDeclaration(value.function.declaration)
                )
                    methods.set(field.name, value.function);
            });
            const holders =
                methods.size > 0
                    ? objectHolders(fn, object, direct, initialized)
                    : undefined;
            const found =
                holders && ![...methods.values()].some(readsThis)
                    ? holderMethodCalls(heldIndex, holders, methods)
                    : undefined;
            for (const [method, list] of found ?? []) calls.set(method, list);
        });
    return calls;
}

/**
 * The locals that alone hold an object literal: the one it initializes,
 * or, for the one value `fn` returns (`fn` neither async nor a
 * generator), the one each of its calls initializes, every call direct.
 */
function objectHolders(
    fn: IrFunction,
    object: IrExpression,
    direct: ReadonlyMap<IrFunction, readonly IrExpression[]>,
    initialized: ReadonlyMap<IrExpression, IrLocal>,
): ReadonlySet<IrLocal> | undefined {
    const own = initialized.get(object);
    if (own) return new Set([own]);
    const sites = direct.get(fn);
    if (fn.async || fn.generator || !sites || sites.length === 0)
        return undefined;
    const returns: IrExpression[] = [];
    let others = 0;
    walkFunction(
        fn,
        () => undefined,
        (statement) => {
            if (statement.kind !== "return") return;
            if (statement.value && unview(statement.value) === object)
                returns.push(object);
            else others++;
        },
    );
    if (returns.length !== 1 || others > 0) return undefined;
    const holders = new Set<IrLocal>();
    for (const site of sites) {
        const local = initialized.get(site);
        if (!local) return undefined;
        holders.add(local);
    }
    return holders;
}

/** Counts reads vs allowed uses across `holders` (including forwarded parameter passes). */
function heldUses(
    index: HeldValueIndex,
    holders: ReadonlySet<IrLocal>,
    visit: (local: IrLocal) => number,
): boolean {
    let reads = 0;
    let allowed = 0;
    for (const local of holders) {
        reads += index.reads.get(local) ?? 0;
        const passed = index.directArgPasses.get(local);
        if (passed)
            for (const [param, count] of passed)
                if (holders.has(param)) allowed += count;
        allowed += visit(local);
    }
    return reads === allowed;
}

/**
 * The calls of an object's methods through the locals holding it
 * (`HeldValueIndex`): each read a call's receiver or a read of a field no
 * method holds; undefined where a read is any other use.
 */
function holderMethodCalls(
    index: HeldValueIndex,
    roots: ReadonlySet<IrLocal>,
    methods: ReadonlyMap<string, IrFunction>,
): Map<IrFunction, IrExpression[]> | undefined {
    const holders = closeHeldLocals(index, roots);
    const calls = new Map<IrFunction, IrExpression[]>();
    const ok = heldUses(index, holders, (local) => {
        let allowed = 0;
        for (const { name, call } of index.methodCalls.get(local) ?? []) {
            const method = methods.get(name);
            if (!method) continue;
            const list = calls.get(method);
            if (list) list.push(call);
            else calls.set(method, [call]);
            allowed++;
        }
        for (const name of index.propertyReads.get(local) ?? [])
            if (!methods.has(name)) allowed++;
        return allowed;
    });
    return ok ? calls : undefined;
}

/**
 * The calls of each closure a local it initializes alone holds (`const
 * create = async (options) => ...`), through that local and the
 * parameters it is passed to (`HeldValueIndex`), where every read calls it
 * or hands it on so; a closure a read takes otherwise is left out.
 */
function heldClosureCalls(
    program: IrProgram,
    index: HeldValueIndex,
): Map<IrFunction, IrExpression[]> {
    const calls = new Map<IrFunction, IrExpression[]>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                const closure =
                    statement.kind === "declare" && statement.initializer
                        ? unview(statement.initializer)
                        : undefined;
                if (
                    statement.kind !== "declare" ||
                    closure?.kind !== "closure" ||
                    statement.local.reassigned
                )
                    return;
                const holders = closeHeldLocals(
                    index,
                    new Set([statement.local]),
                );
                const sites: IrExpression[] = [];
                const ok = heldUses(index, holders, (local) => {
                    const list = index.valueCalls.get(local) ?? [];
                    for (const call of list) sites.push(call);
                    return list.length;
                });
                if (ok && sites.length > 0) calls.set(closure.function, sites);
            },
        );
    return calls;
}

/**
 * Single-pass index of local reads, calls, property reads and direct-call
 * parameter forwarding for `heldClosureCalls` and `objectMethodCalls`.
 */
interface HeldValueIndex {
    readonly reads: ReadonlyMap<IrLocal, number>;
    readonly valueCalls: ReadonlyMap<IrLocal, readonly IrExpression[]>;
    readonly methodCalls: ReadonlyMap<
        IrLocal,
        readonly { readonly name: string; readonly call: IrExpression }[]
    >;
    readonly propertyReads: ReadonlyMap<IrLocal, readonly string[]>;
    readonly directArgPasses: ReadonlyMap<
        IrLocal,
        ReadonlyMap<IrLocal, number>
    >;
    readonly paramArgLocals: ReadonlyMap<IrLocal, ReadonlySet<IrLocal>>;
    readonly argToParams: ReadonlyMap<IrLocal, readonly IrLocal[]>;
}

function buildHeldValueIndex(
    program: IrProgram,
    direct: ReadonlyMap<IrFunction, readonly IrExpression[]>,
): HeldValueIndex {
    const paramArgLocals = new Map<IrLocal, Set<IrLocal>>();
    const argToParams = new Map<IrLocal, IrLocal[]>();
    for (const [fn, sites] of direct) {
        if (sites.length === 0) continue;
        fn.parameters.forEach((parameter, index) => {
            if (
                parameter.rest ||
                parameter.initializer ||
                parameter.local.reassigned
            )
                return;
            const required = new Set<IrLocal>();
            for (const site of sites) {
                const argument = argumentAt(site, index);
                const read = argument && unview(argument);
                if (read?.kind !== "local") return;
                required.add(read.local);
            }
            paramArgLocals.set(parameter.local, required);
            for (const arg of required) {
                const list = argToParams.get(arg);
                if (list) list.push(parameter.local);
                else argToParams.set(arg, [parameter.local]);
            }
        });
    }
    const reads = new Map<IrLocal, number>();
    const valueCalls = new Map<IrLocal, IrExpression[]>();
    const methodCalls = new Map<
        IrLocal,
        { readonly name: string; readonly call: IrExpression }[]
    >();
    const propertyReads = new Map<IrLocal, string[]>();
    const directArgPasses = new Map<IrLocal, Map<IrLocal, number>>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "local") {
                reads.set(
                    expression.local,
                    (reads.get(expression.local) ?? 0) + 1,
                );
                return;
            }
            if (expression.kind === "property") {
                const object = unview(expression.object);
                if (object.kind === "local") {
                    const list = propertyReads.get(object.local);
                    if (list) list.push(expression.name);
                    else propertyReads.set(object.local, [expression.name]);
                }
                return;
            }
            if (expression.kind !== "call") return;
            if (expression.callee.kind === "value") {
                const callee = unview(expression.callee.value);
                if (callee.kind === "local") {
                    const list = valueCalls.get(callee.local);
                    if (list) list.push(expression);
                    else valueCalls.set(callee.local, [expression]);
                }
            } else if (expression.callee.kind === "method") {
                const receiver = unview(expression.callee.receiver);
                if (receiver.kind === "local") {
                    const entry = {
                        name: expression.callee.name,
                        call: expression,
                    };
                    const list = methodCalls.get(receiver.local);
                    if (list) list.push(entry);
                    else methodCalls.set(receiver.local, [entry]);
                }
            } else if (
                expression.callee.kind === "function" &&
                direct.has(expression.callee.function)
            ) {
                const parameters = expression.callee.function.parameters;
                expression.arguments.forEach((argument, index) => {
                    const parameter = parameters[index];
                    if (argument.spread || parameter === undefined) return;
                    const read = unview(argument.value);
                    if (read.kind !== "local") return;
                    let counts = directArgPasses.get(read.local);
                    if (!counts)
                        directArgPasses.set(
                            read.local,
                            (counts = new Map<IrLocal, number>()),
                        );
                    counts.set(
                        parameter.local,
                        (counts.get(parameter.local) ?? 0) + 1,
                    );
                });
            }
        });
    return {
        reads,
        valueCalls,
        methodCalls,
        propertyReads,
        directArgPasses,
        paramArgLocals,
        argToParams,
    };
}

/**
 * The transitive closure of `roots` over direct-call parameters whose
 * every call site passes a local in the set.
 */
function closeHeldLocals(
    index: HeldValueIndex,
    roots: ReadonlySet<IrLocal>,
): Set<IrLocal> {
    const holders = new Set(roots);
    const queue = [...roots];
    for (let head = 0; head < queue.length; head++) {
        const local = queue[head]!;
        for (const param of index.argToParams.get(local) ?? []) {
            if (holders.has(param)) continue;
            const required = index.paramArgLocals.get(param);
            if (!required) continue;
            let allHeld = true;
            for (const arg of required)
                if (!holders.has(arg)) {
                    allHeld = false;
                    break;
                }
            if (allHeld) {
                holders.add(param);
                queue.push(param);
            }
        }
    }
    return holders;
}

/** Each local's stored `type`s (`input.type = "file"`), as generation knows them (`recordLocalInitializers`). */
let storedTypes = new WeakMap<
    IrLocal,
    (GenerationValue | typeof UNKNOWN_AT_GENERATION)[]
>();
/** The `type`s the program stores on a local's element. */
export function storedInputTypes(
    local: IrLocal,
): readonly (GenerationValue | typeof UNKNOWN_AT_GENERATION)[] {
    return storedTypes.get(local) ?? [];
}

/** The locals the program reassigns in the function declaring them alone (`recordLocalInitializers`). */
let ownReassigned = new WeakSet<IrLocal>();
/** Whether a function other than the one declaring a local may reassign it: a call may change its value. */
export function reassignedByClosure(local: IrLocal): boolean {
    return local.reassigned && local.captured && !ownReassigned.has(local);
}

function recordLocalInitializers(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    knownArgumentCache = new WeakMap();
    const reads = new Map<IrLocal, number>();
    storedTypes = new WeakMap();
    unwritten = unwrittenCalls(program);
    const typeAssigns: { local: IrLocal; value: IrExpression | undefined }[] =
        [];

    const unchangingReads = new Map<IrLocal, number>();
    // `readOnlyLiterals`: each local's reads that read a literal of it
    // (a property of it or of its element), and the locals that take it
    // or its element, read so in turn.
    const literalReads = new Map<IrLocal, number>();
    const literalTakers = new Map<IrLocal, IrLocal[]>();
    // The element reads a property read or a taker counts, and the other
    // element reads of each local.
    const readElements = new Set<IrExpression>();
    // The `find` calls a property read or a declared local reads the found
    // element of, and the locals holding one, by the list it is an element of.
    const readFinds = new Set<IrExpression>();
    const foundElements = new Map<IrLocal, IrLocal[]>();
    const elementReads = new Map<IrLocal, number>();
    // The reads of a primitive of a local, at any depth, or that copy it
    // (`privateLiterals`), and the member reads one of them goes through.
    const privateReads = new Map<IrLocal, number>();
    const throughReads = new Set<IrExpression>();
    // The locals an engine operation or object is given (`givenLiterals`).
    const given = new Set<IrLocal>();
    // A store, an update or a delete through a property or an element of
    // a local, at any depth, changes its literal.
    const stores: LiteralStore[] = [];
    const stored = new Set<IrLocal>();
    // The locals each function assigns, and those one not declaring them does.
    const assigned = new Set<IrLocal>();
    const assignedElsewhere = new Set<IrLocal>();
    const storeThrough = (
        value: IrExpression,
        name?: string,
        given?: IrExpression,
    ): void => {
        stores.push({ object: value, name, value: given });
        let object = unview(value);
        for (;;) {
            const found = iterationElementTaker(object, "find");
            if (found) object = unview(found.receiver);
            else if (object.kind === "property" || object.kind === "element")
                object = unview(object.object);
            else break;
        }
        if (object.kind === "local") stored.add(object.local);
    };
    const takenBy = (value: IrExpression, taker: IrLocal): void => {
        const read = unview(value);
        if (read.kind !== "local") return;
        const takers = literalTakers.get(read.local) ?? [];
        takers.push(taker);
        literalTakers.set(read.local, takers);
    };
    const fieldReads = new Map<string, number>();
    const unchangingFieldReads = new Map<string, number>();
    const writtenFields = new Set<string>();
    // `Object.assign` of a source other than an object literal, or a
    // property defined under a name only the run time knows, may write any
    // name: no field is unchanged then.
    let assignsAny = false;
    const assignedSources: IrLocal[] = [];
    const count = <K>(counts: Map<K, number>, key: K) =>
        counts.set(key, (counts.get(key) ?? 0) + 1);
    const calls: (IrExpression & { kind: "call" })[] = [];
    const unchanging = (value: IrExpression): void => {
        const read = unview(value);
        if (read.kind === "local") count(unchangingReads, read.local);
        else if (read.kind === "property")
            count(unchangingFieldReads, read.name);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                const writeTarget =
                    expression.kind === "assign" ||
                    expression.kind === "update" ||
                    expression.kind === "delete"
                        ? expression.target
                        : undefined;
                if (writeTarget?.kind === "local") {
                    const { local } = writeTarget;
                    assigned.add(local);
                    if (local.function !== fn) assignedElsewhere.add(local);
                }
                if (
                    writeTarget?.kind === "property" ||
                    writeTarget?.kind === "element"
                )
                    storeThrough(
                        writeTarget.object,
                        writeTarget.kind === "property"
                            ? writeTarget.name
                            : undefined,
                        expression.kind === "assign" &&
                            expression.operator === undefined
                            ? expression.value
                            : undefined,
                    );
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "property" &&
                    expression.target.name === "type"
                ) {
                    const owner = unview(expression.target.object);
                    if (owner.kind === "local")
                        typeAssigns.push({
                            local: owner.local,
                            value:
                                expression.operator === undefined
                                    ? expression.value
                                    : undefined,
                        });
                }
                if (
                    (expression.kind === "property" ||
                        expression.kind === "element") &&
                    !throughReads.has(expression) &&
                    holdsPrimitives(expression.type)
                ) {
                    let object = unview(expression.object);
                    while (
                        object.kind === "property" ||
                        object.kind === "element"
                    ) {
                        throughReads.add(object);
                        object = unview(object.object);
                    }
                    if (object.kind === "local")
                        count(privateReads, object.local);
                } else if (
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic" &&
                    COPYING_CALLS.has(expression.callee.name)
                )
                    for (const argument of expression.arguments) {
                        const copied = unview(argument.value);
                        if (!argument.spread && copied.kind === "local")
                            count(privateReads, copied.local);
                    }
                if (expression.kind === "local") count(reads, expression.local);
                else if (
                    (expression.kind === "assign" ||
                        expression.kind === "update" ||
                        expression.kind === "delete") &&
                    expression.target.kind === "property" &&
                    !engineObjectStore(expression.target.object)
                )
                    writtenFields.add(expression.target.name);
                const byLibrary = libraryStores(expression);
                for (const { name, value } of byLibrary?.stores ?? []) {
                    if (name === undefined) assignsAny = true;
                    else writtenFields.add(name);
                    storeThrough(byLibrary!.object, name, value);
                }
                for (const source of libraryArguments(
                    expression,
                    "Object.assign",
                )?.slice(1) ?? []) {
                    const object = unview(source);
                    if (object.kind === "local")
                        assignedSources.push(object.local);
                }
                // A spread reads each own property of the object it copies,
                // as a property read does, leaving it as it is.
                if (expression.kind === "object-members")
                    for (const member of expression.members) {
                        const source =
                            member.kind === "spread"
                                ? unview(member.value)
                                : undefined;
                        if (source?.kind === "local")
                            count(literalReads, source.local);
                    }
                // `list.forEach((element, index) => ...)` and `list.map(...)`
                // leave the list as it is, as a loop over it does; the
                // callback's element takes each element.
                const taker =
                    iterationElementTaker(expression, "forEach") ??
                    iterationElementTaker(expression, "map") ??
                    iterationElementTaker(expression, "find");
                const operationName = engineCallName(expression);
                if (expression.kind === "property") {
                    count(fieldReads, expression.name);
                    const object = unview(expression.object);
                    if (object.kind === "local")
                        count(literalReads, object.local);
                    else if (object.kind === "element") {
                        const array = unview(object.object);
                        if (array.kind === "local") {
                            count(literalReads, array.local);
                            readElements.add(object);
                        }
                    } else readFinds.add(object);
                    if (expression.name === "length")
                        unchanging(expression.object);
                } else if (expression.kind === "element") {
                    unchanging(expression.object);
                    // An element read on its own: one of an unchanged array
                    // literal aliases nothing (`unchangedElements`).
                    const array = unview(expression.object);
                    if (array.kind === "local" && !readElements.has(expression))
                        count(elementReads, array.local);
                } else if (
                    operationName !== undefined &&
                    expression.kind === "call"
                ) {
                    const operation = engineOperation(operationName);
                    for (const [
                        index,
                        argument,
                    ] of expression.arguments.entries())
                        if (!argument.spread) {
                            const parameter = operation?.parameters[index];
                            // An output parameter is a store even when the operation
                            // can fail without writing. Its aliases are not literals.
                            if (
                                parameter?.kind === "bag" &&
                                parameter.writesFields
                            ) {
                                for (const name of parameter.writesFields) {
                                    storeThrough(argument.value, name);
                                    writtenFields.add(name);
                                }
                                continue;
                            }
                            unchanging(argument.value);
                            // An operation's argument, or an element or a
                            // field of an array or object literal it takes,
                            // at any depth, which it reads.
                            const operandLocals = (
                                value: IrExpression,
                            ): IrLocal[] => {
                                const read = unview(value);
                                return read.kind === "local"
                                    ? [read.local]
                                    : read.kind === "array"
                                      ? read.elements.flatMap((element) =>
                                            element.spread
                                                ? []
                                                : operandLocals(element.value),
                                        )
                                      : read.kind === "object"
                                        ? read.fields.flatMap((field) =>
                                              field ? operandLocals(field) : [],
                                          )
                                        : [];
                            };
                            for (const local of operandLocals(argument.value)) {
                                count(literalReads, local);
                                given.add(local);
                            }
                        }
                } else if (taker) {
                    unchanging(taker.receiver);
                    // The element a `find` answers with is the list's own.
                    if (
                        !iterationElementTaker(expression, "find") ||
                        readFinds.has(expression) ||
                        holdsPrimitives(expression.type)
                    )
                        takenBy(taker.receiver, taker.element);
                    iteratedLists.set(taker.element, taker.receiver);
                } else if (expression.kind === "call") calls.push(expression);
                else if (
                    expression.kind === "assign" &&
                    !expression.operator &&
                    expression.target.kind === "property" &&
                    engineHandleKind(unview(expression.target.object).type)
                ) {
                    const value = unview(expression.value);
                    if (value.kind === "local") {
                        count(literalReads, value.local);
                        given.add(value.local);
                    }
                }
                // `list.push(...)`: an array method changing its receiver.
                const callee =
                    expression.kind === "call" ? expression.callee : undefined;
                const receiver =
                    (callee?.kind === "method" ||
                        callee?.kind === "intrinsic") &&
                    callee.receiver &&
                    mutatingArrayMethods.has(
                        callee.name.slice(callee.name.lastIndexOf(".") + 1),
                    )
                        ? unview(callee.receiver)
                        : undefined;
                if (receiver) storeThrough(receiver);
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer) {
                    const element = unview(statement.initializer);
                    // A primitive element aliases nothing, nor does a
                    // function's (the literal holds the function itself):
                    // a read of the element on its own.
                    if (
                        element.kind === "element" &&
                        !holdsOnly(statement.local.type, [
                            "number",
                            "string",
                            "boolean",
                        ]) &&
                        !isFunctionType(statement.local.type)
                    ) {
                        takenBy(element.object, statement.local);
                        readElements.add(element);
                    } else if (element.kind === "local")
                        // An alias (`const A = B`) holds the same literal.
                        takenBy(element, statement.local);
                    const list = iterationElementTaker(element, "find");
                    const from = list && unview(list.receiver);
                    if (from?.kind === "local") {
                        readFinds.add(element);
                        if (!holdsPrimitives(element.type)) {
                            const found = foundElements.get(from.local) ?? [];
                            found.push(statement.local);
                            foundElements.set(from.local, found);
                        }
                    }
                }
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    !statement.local.reassigned
                ) {
                    recordLocalInitializer(
                        statement.local,
                        statement.initializer,
                    );
                    const { declaration } = statement.local;
                    if (ts.isVariableDeclaration(declaration))
                        declaredLocals.set(declaration.name, statement.local);
                } else if (statement.kind === "for-of") {
                    // Iterating a value leaves it as it is; its local takes
                    // each element, as a declaration of one does: a
                    // primitive or a function aliasing nothing.
                    unchanging(statement.iterable);
                    if (!statement.local.reassigned) {
                        loopIterables.set(statement.local, statement.iterable);
                        iteratedLists.set(statement.local, statement.iterable);
                        if (
                            !holdsOnly(statement.local.type, [
                                "number",
                                "string",
                                "boolean",
                            ]) &&
                            !isFunctionType(statement.local.type)
                        )
                            takenBy(statement.iterable, statement.local);
                        else {
                            const list = unview(statement.iterable);
                            if (list.kind === "local")
                                count(literalReads, list.local);
                        }
                    }
                }
            },
        );
    ownReassigned = new WeakSet(
        [...assigned].filter((local) => !assignedElsewhere.has(local)),
    );
    readOnlyLiterals = new WeakSet();
    givenLiterals = new WeakSet();
    let aliases: LiteralAliases | undefined;
    literalWrites = () =>
        (aliases ??= literalAliases(program, checker, {
            isScalar: isPresentScalar,
            isPartial: isPartialRecord,
        }));
    for (const { local, value } of typeAssigns) {
        let types = storedTypes.get(local);
        if (!types) storedTypes.set(local, (types = []));
        types.push(
            value !== undefined
                ? generationValue(value)
                : UNKNOWN_AT_GENERATION,
        );
    }
    // An argument a program function's parameter takes, before any spread:
    // passing it leaves it as it is where every read of the parameter does,
    // to a fixpoint over the calls; and the parameter takes its literal
    // (`readOnlyLiterals`).
    const unchangedRead = (local: IrLocal): boolean =>
        !local.reassigned && reads.get(local) === unchangingReads.get(local);
    const passes: (
        { argument: IrExpression; parameter: IrLocal } | undefined
    )[] = calls.flatMap((call) => {
        const callee = programCallee(call);
        const spread = call.arguments.findIndex((each) => each.spread);
        return callee
            ? call.arguments
                  .slice(0, spread < 0 ? undefined : spread)
                  .flatMap((argument, index) => {
                      const parameter = callee.parameters[index];
                      return parameter && !parameter.rest
                          ? [
                                {
                                    argument: argument.value,
                                    parameter: parameter.local,
                                },
                            ]
                          : [];
                  })
            : [];
    });
    for (const fn of program.functions)
        for (const parameter of fn.parameters)
            if (!parameter.rest && parameter.initializer)
                passes.push({
                    argument: parameter.initializer,
                    parameter: parameter.local,
                });
    for (const pass of passes) if (pass) takenBy(pass.argument, pass.parameter);
    for (let passed = true; passed;) {
        passed = false;
        for (const [index, pass] of passes.entries())
            if (pass && unchangedRead(pass.parameter)) {
                unchanging(pass.argument);
                passes[index] = undefined;
                passed = true;
            }
    }
    programFields.set(program, {
        stores,
        storedValues: storedValuesByName(stores),
        written: assignsAny ? undefined : writtenFields,
        changing: new Set(
            [...fieldReads].flatMap(([name, total]) =>
                unchangingFieldReads.get(name) === total ? [] : [name],
            ),
        ),
    });
    // `Object.assign` copies its sources' fields, leaving them as they
    // are: an object literal of primitives, of which the target aliases
    // nothing, is read so.
    for (const local of assignedSources) {
        const initializer = localInitializer(local);
        const literal = initializer && unview(initializer);
        if (
            literal?.kind === "object" &&
            literal.fields.every(
                (field) =>
                    !field ||
                    holdsOnly(field.type, ["number", "string", "boolean"]),
            )
        )
            count(literalReads, local);
    }
    for (const local of unchangingReads.keys())
        if (unchangedRead(local)) unchangedLocals.add(local);
    // A never-reassigned local initialized with `Object.freeze` over a direct
    // literal whose fields/elements are all primitives (or an alias of one)
    // cannot be mutated at run time regardless of how callers use it.
    const isPrimitiveType = (value: IrExpression | undefined): boolean =>
        value !== undefined && holdsPrimitives(value.type);
    const isFrozenPrimitiveLiteral = (
        local: IrLocal,
        seen = new Set<IrLocal>(),
    ): boolean => {
        if (local.reassigned || seen.has(local)) return false;
        seen.add(local);
        const initializer = localInitializer(local);
        if (!initializer) return false;
        const read = unview(initializer);
        if (read.kind === "local")
            return isFrozenPrimitiveLiteral(read.local, seen);
        const frozen = frozenArgument(read);
        if (!frozen) return false;
        const target = unview(frozen);
        if (target.kind === "object")
            return target.fields.every((field) => isPrimitiveType(field));
        if (target.kind === "object-members")
            return target.members.every((member) => {
                if (member.kind === "field")
                    return isPrimitiveType(member.value);
                if (member.kind !== "spread") return false;
                const spread = unview(member.value);
                return (
                    spread.kind === "local" &&
                    isFrozenPrimitiveLiteral(spread.local, seen)
                );
            });
        if (target.kind === "array")
            return target.elements.every(
                (element) => !element.spread && isPrimitiveType(element.value),
            );
        return false;
    };
    const frozenPrimitiveLocals = new Set<IrLocal>();
    // The greatest set of locals whose every read reads a literal of them
    // or is taken by a local of the set (plus frozen primitive literals).
    const candidates = new Set(
        [
            ...reads.keys(),
            ...[...literalTakers.values(), ...foundElements.values()].flat(),
        ].filter((local) => {
            if (local.reassigned || stored.has(local)) return false;
            if (isFrozenPrimitiveLiteral(local)) {
                frozenPrimitiveLocals.add(local);
                return true;
            }
            return (
                (reads.get(local) ?? 0) ===
                (literalReads.get(local) ?? 0) +
                    (literalTakers.get(local)?.length ?? 0) +
                    (elementReads.has(local) &&
                    unchangedElements(
                        local,
                        assignsAny ? undefined : writtenFields,
                    )
                        ? elementReads.get(local)!
                        : 0)
            );
        }),
    );
    for (let changed = true; changed;) {
        changed = false;
        for (const local of candidates)
            if (
                !frozenPrimitiveLocals.has(local) &&
                [
                    ...(literalTakers.get(local) ?? []),
                    ...(foundElements.get(local) ?? []),
                ].some((taker) => !candidates.has(taker))
            ) {
                candidates.delete(local);
                changed = true;
            }
    }
    readOnlyLiterals = new WeakSet(candidates);
    // A write through an alias also invalidates its initializer for the
    // partial evaluator. Newly added roots are visited by this same loop.
    for (const local of stored) {
        const initializer = localInitializer(local);
        const source = initializer && unview(initializer);
        if (source?.kind === "local") stored.add(source.local);
    }
    changedLiterals = new WeakSet(stored);
    privateLiterals = new WeakSet(
        [...privateReads.keys()].filter(
            (local) =>
                !local.reassigned &&
                !stored.has(local) &&
                reads.get(local) === privateReads.get(local),
        ),
    );
    // One gives what the locals that take it or its elements do.
    for (let grown = true; grown;) {
        grown = false;
        for (const local of candidates)
            if (
                !given.has(local) &&
                [
                    ...(literalTakers.get(local) ?? []),
                    ...(foundElements.get(local) ?? []),
                ].some((taker) => given.has(taker))
            ) {
                given.add(local);
                grown = true;
            }
    }
    givenLiterals = new WeakSet(given);
}

/**
 * The literal a record local holds from its start: its initializer, or the
 * argument of a parameter's one call site (`parameterArguments`).
 */
function recordInitializer(local: IrLocal): IrExpression | undefined {
    const passed = getParameterArguments(local);
    return (
        localInitializer(local) ??
        (passed?.length === 1 ? passed[0] : undefined)
    );
}

/**
 * The document a value is at generation when it is a literal the program
 * reads as data (a node material's graph): its own value, or that of the
 * object or array literal a local never reassigned was declared with,
 * which generation folds; `UNKNOWN_AT_GENERATION` for anything computed.
 */
export function generationDocument(
    expression: IrExpression,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const read = unview(expression);
    // A literal the program changes in place is the run's (`changedLiterals`).
    if (read.kind === "local" && changedLiterals.has(read.local))
        return UNKNOWN_AT_GENERATION;
    const initializer =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    return generationValue(initializer ?? expression);
}

/**
 * The value an expression has at generation: the partial evaluator's
 * answer over constants, arithmetic and template literals of them, array and object literals of
 * them, reads of primitive locals never reassigned (`localInitializers`)
 * and primitives of literals no read changes (`readOnlyLiterals`);
 * `UNKNOWN_AT_GENERATION` for anything else.
 */
export function generationValue(
    expression: IrExpression,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (expressionPathValues.has(expression))
        return expressionPathValues.get(expression)!;
    switch (expression.kind) {
        case "constant":
            return decodedDocuments.has(expression)
                ? decodedDocuments.get(expression)
                : expression.value;
        case "view":
            return generationValue(expression.value);
        case "local": {
            const onPath = pathValues.get(expression.local);
            if (onPath && "value" in onPath)
                return typeof onPath.value === "object" &&
                    onPath.value !== null &&
                    (partialRecordValues.has(onPath.value) ||
                        presentScalarValues.has(onPath.value))
                    ? UNKNOWN_AT_GENERATION
                    : onPath.value;
            // The literal a followed call passes the parameter on this path.
            if (onPath) return readOnlyValue(expression.local, onPath.literal);
            if (
                engineHandleKind(expression.local.type) === undefined &&
                getParameterArguments(expression.local) !== undefined
            ) {
                const known = knownArgument(expression.local);
                return known ? generationValue(known) : UNKNOWN_AT_GENERATION;
            }
            const initializer = localInitializer(expression.local);
            return initializer
                ? readOnlyValue(expression.local, initializer)
                : UNKNOWN_AT_GENERATION;
        }
        case "element": {
            const object = unview(expression.object);
            // An element of an array a path holds a local at, or an alias
            // of one (a destructured loop head's `tmp = element`).
            const held =
                object.kind === "local" ? pathHeld(object.local) : undefined;
            if (held && "value" in held) {
                const index = generationValue(expression.index);
                const array = held.value;
                return isGenerationList(array) &&
                    typeof index === "number" &&
                    Number.isInteger(index) &&
                    index >= 0 &&
                    index < array.length
                    ? array[index]!
                    : UNKNOWN_AT_GENERATION;
            }
            // A primitive element of a literal no read changes.
            const element = literalElement(expression);
            const value = element
                ? generationValue(element)
                : UNKNOWN_AT_GENERATION;
            return typeof value === "object" && value !== null
                ? UNKNOWN_AT_GENERATION
                : value;
        }
        case "property": {
            if (expression.name === "msaaSamples") {
                const samples = engineSampleCount(expression.object);
                if (samples !== undefined) return samples;
            }
            const object = unview(expression.object);
            // A known string's length.
            if (expression.name === "length") {
                const text = generationValue(object);
                if (typeof text === "string") return text.length;
            }
            // A member of a record a path holds a local at, at any depth.
            const onPath = pathMember(object);
            if (onPath) {
                if (
                    expression.optional &&
                    (onPath.value === undefined || onPath.value === null)
                )
                    return undefined;
                const member = recordMember(onPath.value, expression.name);
                return isPartialRecord(member) ? UNKNOWN_AT_GENERATION : member;
            }
            // A primitive of a literal no read changes (`INFO.cellWidthPx`).
            const literal = literalOf(expression.object);
            if (literal) return literalProperty(literal, expression.name);
            // A member of a decoded document (`json.blocks`), at any depth,
            // or a primitive member of a read-only generation record.
            const owner = generationValue(object);
            if (
                typeof owner === "object" &&
                owner !== null &&
                documentObjects.has(owner)
            )
                return documentMember(owner, expression.name);
            if (
                isGenerationRecord(owner) &&
                frozenGenerationRecords.has(owner)
            ) {
                if (Object.hasOwn(owner, expression.name)) {
                    const member = owner[expression.name];
                    return typeof member === "object" && member !== null
                        ? UNKNOWN_AT_GENERATION
                        : member;
                }
                return expression.name in Object.prototype
                    ? UNKNOWN_AT_GENERATION
                    : undefined;
            }
            return returnedRecordMember(object, expression.name);
        }
        // A chain whose links generation knows: none is null or undefined
        // where it knows the whole.
        case "optional-chain":
            return generationValue(expression.value);
        // The pin's `wgsl` tag (src/shader/wgsl.ts) joins the cooked
        // strings with `String` of each value.
        case "tagged-template":
            return pinnedWgslTemplate(expression)
                ? foldTemplate(
                      expression.strings,
                      expression.values,
                      generationValue,
                  )
                : UNKNOWN_AT_GENERATION;
        // A template literal joins its strings with `String` of each value.
        case "template":
            return foldTemplate(
                expression.strings,
                expression.values,
                generationValue,
            );
        case "unary": {
            if (expression.operator === "typeof") {
                const native = nativeTypeof(expression.operand);
                if (native) return native;
            }
            const operand = generationValue(expression.operand);
            if (
                operand === UNKNOWN_AT_GENERATION &&
                isPathPartialRecord(expression.operand)
            ) {
                if (expression.operator === "typeof") return "object";
                if (expression.operator === "!") return false;
            }
            return foldUnary(expression.operator, operand);
        }
        case "binary": {
            const left = generationValue(expression.left);
            const right = generationValue(expression.right);
            if (
                (expression.operator === "===" ||
                    expression.operator === "!==" ||
                    expression.operator === "==" ||
                    expression.operator === "!=") &&
                ((left === UNKNOWN_AT_GENERATION &&
                    isPathNonNullish(expression.left) &&
                    (right === undefined || right === null)) ||
                    (right === UNKNOWN_AT_GENERATION &&
                        isPathNonNullish(expression.right) &&
                        (left === undefined || left === null)))
            )
                return (
                    expression.operator === "!==" ||
                    expression.operator === "!="
                );
            return foldBinary(expression.operator, left, right);
        }
        // The branch a known test takes.
        case "conditional": {
            const test = generationValue(expression.test);
            if (test === UNKNOWN_AT_GENERATION)
                return isPathPartialRecord(expression.test)
                    ? generationValue(expression.then)
                    : test;
            return generationValue(
                generationTruthy(test) ? expression.then : expression.otherwise,
            );
        }
        case "logical": {
            const left = generationValue(expression.left);
            if (left === UNKNOWN_AT_GENERATION)
                return expression.operator === "&&" &&
                    isPathPartialRecord(expression.left)
                    ? generationValue(expression.right)
                    : left;
            return takesRight(expression.operator, left)
                ? generationValue(expression.right)
                : left;
        }
        case "call":
            return generationCall(expression);
        case "array":
        case "object":
        case "object-members":
            return foldLiteral(expression, generationValue);
        default:
            return UNKNOWN_AT_GENERATION;
    }
}

/**
 * `typeof value` the native platform answers whatever the run: a global or
 * a canvas element's member with a known native type, the canvas read without
 * effects; undefined otherwise.
 */
export function nativeTypeof(
    operand: IrExpression,
): "function" | "object" | undefined {
    const read = unview(operand);
    if (read.kind === "global" && read.name === "Atomics") return "object";
    if (read.kind === "global" && NATIVE_FUNCTION_GLOBALS.has(read.name))
        return "function";
    return read.kind === "property" &&
        CANVAS_FUNCTION_MEMBERS.has(read.name) &&
        read.object.type.getNonNullableType().getSymbol()?.name ===
            "HTMLCanvasElement" &&
        !hasEffects(read.object, false)
        ? "function"
        : undefined;
}

/** Whether `expression` is a local or path member currently bound to a partial generation record (`partialRecordValues`). */
function isPathPartialRecord(expression: IrExpression): boolean {
    const onPath = pathMember(expression);
    return Boolean(onPath && isPartialRecord(onPath.value));
}

/** Whether `expression` is a local or path member currently bound to a partial generation record or present scalar. */
function isPathNonNullish(
    expression: IrExpression,
    seen: ReadonlySet<IrLocal> = new Set(),
): boolean {
    const onPath = pathMember(expression);
    if (
        onPath &&
        (isPartialRecord(onPath.value) || isPresentScalar(onPath.value))
    )
        return true;
    const read = unview(expression);
    if (
        read.kind === "local" &&
        !read.local.reassigned &&
        !seen.has(read.local)
    ) {
        const init = localInitializer(read.local);
        if (init) {
            const next = new Set(seen);
            next.add(read.local);
            return isPathNonNullish(init, next);
        }
    }
    return false;
}

/**
 * What a path holds a local at (`withPathValues`), or a member chain of it
 * (`opts.tone`); undefined for another expression.
 */
export function pathMember(
    expression: IrExpression,
): { readonly value: GenerationValue } | undefined {
    const read = unview(expression);
    if (read.kind === "optional-chain") return pathMember(read.value);
    if (read.kind === "local") {
        const held = pathValues.get(read.local);
        return held && "value" in held ? held : undefined;
    }
    if (read.kind !== "property") return undefined;
    const owner = pathMember(read.object);
    if (!owner) return undefined;
    if (read.optional && (owner.value === undefined || owner.value === null))
        return { value: undefined };
    const value = recordMember(owner.value, read.name);
    return value === UNKNOWN_AT_GENERATION ? undefined : { value };
}

/** The intrinsics creating an element of a tag. */
const CREATION_TAG_ARGUMENT: ReadonlyMap<string, number> = new Map([
    ["document.createElement", 0],
    ["Document.prototype.createElement", 0],
    ["document.createElementNS", 1],
    ["Document.prototype.createElementNS", 1],
]);

/** The tag argument of an element creation, in lower case when generation knows it. */
export function elementCreation(
    expression: IrExpression,
): { readonly tag: string | undefined } | undefined {
    const call = unview(expression);
    if (call.kind !== "call" || call.callee.kind !== "intrinsic")
        return undefined;
    const index = CREATION_TAG_ARGUMENT.get(call.callee.name);
    if (index === undefined) return undefined;
    const tag = call.arguments[index];
    const known = tag && !tag.spread ? generationValue(tag.value) : undefined;
    return { tag: typeof known === "string" ? known.toLowerCase() : undefined };
}

/** Whether a value generation knows is a record of them: an object, no array, no null. */
export function isGenerationRecord(
    value: unknown,
): value is { readonly [key: string]: GenerationValue } {
    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        !presentScalarValues.has(value)
    );
}

/**
 * An options record generation knows, each of its keys one of `names`:
 * the record; `refuseRecord` refuses another value, `refuseKey` another key.
 */
export function knownOptionRecord(
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined,
    names: readonly string[],
    refuseRecord: () => never,
    refuseKey: (name: string) => never,
): { readonly [key: string]: GenerationValue } {
    if (!isGenerationRecord(known)) return refuseRecord();
    for (const name of Object.keys(known))
        if (!names.includes(name)) refuseKey(name);
    return known;
}

/** A list of `count` numbers generation knows, or undefined. */
export function numberLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined,
    count: number,
): number[] | undefined {
    if (!Array.isArray(value) || value.length !== count) return undefined;
    const lanes = value.filter(
        (lane): lane is number => typeof lane === "number",
    );
    return lanes.length === count ? lanes : undefined;
}

/** A record's numbers at `lanes`, in order, where generation knows each; undefined otherwise. */
export function recordLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined,
    lanes: readonly string[],
): number[] | undefined {
    if (!isGenerationRecord(value)) return undefined;
    const numbers = lanes
        .map((lane) => value[lane])
        .filter((lane): lane is number => typeof lane === "number");
    return numbers.length === lanes.length ? numbers : undefined;
}

/** A three-lane value's lanes: `[x, y, z]` or `{ x, y, z }`. */
export function vectorLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): readonly number[] | undefined {
    return numberLanes(value, 3) ?? recordLanes(value, ["x", "y", "z"]);
}

/** Whether a value generation knows is an array of them. */
export function isGenerationList(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): value is readonly GenerationValue[] {
    return Array.isArray(value);
}

/** An array or object literal of the values `evaluate` answers for its parts, where it knows each. */
export function foldLiteral(
    literal: IrExpression & { kind: "array" | "object" | "object-members" },
    evaluate: (
        part: IrExpression,
    ) => GenerationValue | typeof UNKNOWN_AT_GENERATION,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (literal.kind === "array") {
        const elements: GenerationValue[] = [];
        for (const element of literal.elements) {
            const value = evaluate(element.value);
            if (value === UNKNOWN_AT_GENERATION) return value;
            if (!element.spread) elements.push(value);
            else if (isGenerationList(value)) elements.push(...value);
            else return UNKNOWN_AT_GENERATION;
        }
        return madeBy(literal.node, elements);
    }
    const fields: Record<string, GenerationValue> = {};
    if (literal.kind === "object") {
        for (const [field, { name }] of literal.layout.fields.entries()) {
            const value = evaluate(literal.fields[field]!);
            if (value === UNKNOWN_AT_GENERATION) return value;
            fields[name] = value;
        }
        return madeBy(literal.node, fields);
    }
    for (const member of literal.members) {
        if (member.kind !== "field" && member.kind !== "spread")
            return UNKNOWN_AT_GENERATION;
        const value = evaluate(member.value);
        if (value === UNKNOWN_AT_GENERATION) return value;
        if (member.kind === "field")
            fields[literal.layout.fields[member.field]!.name] = value;
        else if (isGenerationRecord(value)) Object.assign(fields, value);
        else return UNKNOWN_AT_GENERATION;
    }
    return madeBy(literal.node, fields);
}

/**
 * `device.queue.writeTexture({ texture: pixels.texture }, texels, ...)` on
 * the engine's GPU device (`engineDevice`): the texture object it uploads
 * (`pixels`) and the texels; undefined for another call, or a destination
 * other than a texture object's GPU texture.
 */
export function pixelsTextureUpload(
    expression: IrExpression,
): { texture: IrExpression; texels: IrExpression | undefined } | undefined {
    const [destination, texels] =
        deviceQueueCall(expression, "writeTexture") ?? [];
    const field = destination && objectField(destination.value, "texture");
    const read = field && unview(field);
    return read?.kind === "property" && read.name === "texture"
        ? { texture: read.object, texels: texels?.value }
        : undefined;
}

/** The arguments of `device.queue.<method>(...)` on the engine's GPU device (`engineDevice`); undefined for another call. */
export function deviceQueueCall(
    expression: IrExpression,
    method: "writeBuffer" | "writeTexture",
): readonly IrArgument[] | undefined {
    if (expression.kind !== "call") return undefined;
    const callee = expression.callee;
    const receiver =
        (callee.kind === "method" && callee.name === method) ||
        (callee.kind === "intrinsic" &&
            callee.name === `GPUQueue.prototype.${method}`)
            ? callee.receiver
            : undefined;
    const queue = receiver && unview(receiver);
    return queue?.kind === "property" &&
        queue.name === "queue" &&
        engineDevice(queue.object)
        ? expression.arguments
        : undefined;
}

/** Whether a value is the engine's GPU device: `engine._device`, or a local declared with it. */
function engineDevice(expression: IrExpression): boolean {
    const value = unview(expression);
    const initializer =
        value.kind === "local" && !value.local.reassigned
            ? localInitializer(value.local)
            : undefined;
    const read = initializer ? unview(initializer) : value;
    return (
        read.kind === "property" &&
        read.name === "_device" &&
        engineHandleKind(unview(read.object).type) === "engine"
    );
}

/**
 * Whether a tagged template's tag is the pin's `wgsl` (src/shader/wgsl.ts),
 * which joins the cooked strings with `String` of each value, as a
 * template literal does.
 */
export function pinnedWgslTemplate(
    expression: IrExpression & { kind: "tagged-template" },
): boolean {
    const callee = expression.callee;
    const read = callee.kind === "value" ? unview(callee.value) : undefined;
    const tag =
        callee.kind === "intrinsic"
            ? callee.name
            : read?.kind === "global"
              ? read.name
              : undefined;
    return tag === PINNED_WGSL_TAG;
}

/** The code of the program no call names, found once per pass (`recordLocalInitializers`). */
let unwritten: UnwrittenCalls = {
    accessors: new Set(),
    getters: false,
    conversions: false,
    iterators: false,
};

/**
 * A primitive member of the record a synchronous program helper returns,
 * an object literal ending it or the one a local it returns was declared
 * with (`generateWorld({ width: 96 }).width`), read
 * through the locals and parameters holding the call: the field's value
 * with the helper's parameters at what the call passes (their defaults
 * where it passes none), where no store of the program changes that member
 * of what the locals holding the record hold, whatever type it is written
 * through (`LiteralAliases.changes`); `UNKNOWN_AT_GENERATION` otherwise. A
 * call no local holds (`holder`) runs only where the member is read: it must
 * change nothing, as the value stands in its place.
 */
function returnedRecordMember(
    object: IrExpression,
    name: string,
    holder?: IrLocal,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const read = unview(object);
    if (read.kind === "local") {
        if (readingLocals.has(read.local)) return UNKNOWN_AT_GENERATION;
        const source =
            literalBound(read.local) ??
            (read.local.reassigned ? undefined : localInitializer(read.local));
        if (!source) return UNKNOWN_AT_GENERATION;
        readingLocals.add(read.local);
        try {
            return returnedRecordMember(source, name, read.local);
        } finally {
            readingLocals.delete(read.local);
        }
    }
    const fn =
        read.kind === "call" && read.callee.kind === "function"
            ? read.callee.function
            : undefined;
    if (read.kind !== "call" || !fn || fn.async || fn.generator)
        return UNKNOWN_AT_GENERATION;
    const last = returnedLast(fn);
    if (
        !holder &&
        (read.arguments.some((each) => hasEffects(each.value, unwritten)) ||
            last?.before.some(
                (each) =>
                    each.kind !== "declare" ||
                    (each.initializer &&
                        hasEffects(each.initializer, unwritten)),
            ))
    )
        return UNKNOWN_AT_GENERATION;
    // The literal returned, or the one a local it returns was declared with.
    const returned = last && unview(last.returned);
    const own =
        returned?.kind === "local" && !returned.local.reassigned
            ? returned.local
            : undefined;
    const record = own ? localInitializer(own) : returned;
    const field = record && objectField(record, name);
    if (!field) return UNKNOWN_AT_GENERATION;
    // Each parameter at its argument, or its default where the call
    // passes none: a primitive generation knows by value, another as the
    // literal generation reads it at (`withPathValues`).
    const bound = new Map<IrLocal, GenerationValue>();
    const literals = new Map<IrLocal, IrExpression>();
    for (const [index, parameter] of fn.parameters.entries()) {
        const argument = read.arguments[index];
        if (parameter.rest || parameter.local.reassigned || argument?.spread)
            return UNKNOWN_AT_GENERATION;
        const given = argument && generationValue(argument.value);
        // An argument that is undefined takes the default.
        const source =
            parameter.initializer && given === undefined
                ? parameter.initializer
                : argument?.value;
        if (!source) continue;
        const value =
            source === argument?.value ? given! : generationValue(source);
        if (
            value !== UNKNOWN_AT_GENERATION &&
            (value === null || typeof value !== "object")
        )
            bound.set(parameter.local, value);
        else literals.set(parameter.local, source);
    }
    const value = withPathValues(bound, () => generationValue(field), literals);
    return value !== UNKNOWN_AT_GENERATION &&
        (value === null || typeof value !== "object") &&
        !changesField([holder, own], name)
        ? value
        : UNKNOWN_AT_GENERATION;
}

/** Whether a store may change the field `name` of the objects `locals` hold themselves. */
const changesField = (
    locals: readonly (IrLocal | undefined)[],
    name: string,
): boolean =>
    locals.some((local) => local && literalWrites().changes(local, 0, [name]));

/**
 * What a read of a field of an object literal may give, the literal being
 * the one the object holds or a program function returns last
 * (`const { sun } = createWorldLights()`): what the literal gives it, and
 * where a store may change it, what the stores of the name give. Undefined
 * where no literal makes the field.
 */
export function literalFieldValues(
    program: IrProgram,
    object: IrExpression,
    name: string,
): { readonly made: IrExpression; readonly stored: StoredValues } | undefined {
    const read = unview(object);
    const held = heldValue(read);
    const called = programCallee(held);
    const last =
        called && !called.async && !called.generator
            ? returnedLast(called)?.returned
            : undefined;
    const made = objectField(last ?? held, name);
    if (!made) return undefined;
    const locals = [read, last && unview(last)].map((each) =>
        each?.kind === "local" ? each.local : undefined,
    );
    return {
        made,
        stored:
            unwrittenField(program, name) || !changesField(locals, name)
                ? NOTHING_STORED
                : analyzedFields(program).storedValues(name),
    };
}

/** A record's own property generation knows; a decoded document's member (`documentMember`). */
export function recordMember(
    record: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    name: string,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (
        typeof record === "object" &&
        record !== null &&
        documentObjects.has(record)
    )
        return documentMember(record, name);
    if (typeof record !== "object" || record === null || Array.isArray(record))
        return UNKNOWN_AT_GENERATION;
    if (Object.hasOwn(record, name))
        return (record as { readonly [key: string]: GenerationValue })[name]!;
    return isPartialRecord(record) || name in Object.prototype
        ? UNKNOWN_AT_GENERATION
        : undefined;
}

/** The program functions whose return `returnedValue` is evaluating. */
const evaluatingFunctions = new Set<IrFunction>();

/**
 * What a call of a program function returns where generation knows it: a
 * synchronous function whose body generation runs (`bodyValue`), each
 * parameter at the value generation knows its argument at (its
 * initializer's where that is undefined or the call passes none), or at the
 * function an argument is (`callbackFunction`), which a call of the
 * parameter then runs.
 */
function returnedValue(
    fn: IrFunction,
    args: readonly IrArgument[],
    evaluateArg: (
        index: number,
    ) => GenerationValue | typeof UNKNOWN_AT_GENERATION,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (
        fn.async ||
        fn.generator ||
        fn.owner ||
        args.length > fn.parameters.length ||
        evaluatingFunctions.has(fn)
    )
        return UNKNOWN_AT_GENERATION;
    const bound = new Map<IrLocal, GenerationValue>();
    const callbacks = new Map<IrLocal, IrExpression>();
    for (const [index, parameter] of fn.parameters.entries()) {
        const passed = args[index]?.value;
        const callback = passed && callbackFunction(passed);
        if (parameter.rest) return UNKNOWN_AT_GENERATION;
        if (callback) {
            callbacks.set(parameter.local, {
                kind: "closure",
                node: passed.node,
                type: passed.type,
                function: callback,
            });
            continue;
        }
        const given = index < args.length ? evaluateArg(index) : undefined;
        const value =
            given === undefined && parameter.initializer
                ? generationValue(parameter.initializer)
                : given;
        if (value === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
        bound.set(parameter.local, value);
    }
    evaluatingFunctions.add(fn);
    try {
        return bodyValue(fn.body, bound, callbacks);
    } finally {
        evaluatingFunctions.delete(fn);
    }
}

export type PureCalleeResult<T> =
    | { readonly returned: true; readonly value: T }
    | { readonly returned: false }
    | undefined;

/**
 * Evaluates a pure, branch-settled function block (`return` / `if` / `block` /
 * non-reassigned `declare`) through `ops`.
 */
export function evalPureCallee<T>(
    block: IrBlock,
    ops: {
        readonly onReturn: (value: IrExpression | undefined) => T;
        readonly evalTest: (test: IrExpression) => boolean | undefined;
        readonly evalDeclare: (
            local: IrLocal,
            initializer: IrExpression | undefined,
        ) => boolean;
    },
): PureCalleeResult<T> {
    for (const stmt of block.statements) {
        if (stmt.kind === "return") {
            return { returned: true, value: ops.onReturn(stmt.value) };
        }
        if (stmt.kind === "if") {
            const taken = ops.evalTest(stmt.test);
            if (taken === undefined) return undefined;
            const branch = taken ? stmt.then : stmt.otherwise;
            if (branch) {
                const res = evalPureCallee(branch, ops);
                if (!res || res.returned) return res;
            }
            continue;
        }
        if (stmt.kind === "block") {
            const res = evalPureCallee(stmt.body, ops);
            if (!res || res.returned) return res;
            continue;
        }
        if (stmt.kind === "declare" && !stmt.local.reassigned) {
            if (!ops.evalDeclare(stmt.local, stmt.initializer))
                return undefined;
            continue;
        }
        return undefined;
    }
    return { returned: false };
}

/**
 * The value a function returns where generation knows it (`evalPureCallee`),
 * its `const` locals bound to theirs: one generation does not know, and
 * whose evaluation changes nothing, is read through its initializer.
 */
function bodyValue(
    body: IrBlock,
    bound: Map<IrLocal, GenerationValue>,
    callbacks: ReadonlyMap<IrLocal, IrExpression>,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const known = (expression: IrExpression) =>
        withPathValues(bound, () => generationValue(expression), callbacks);
    const result = evalPureCallee(body, {
        onReturn: (value) => (value ? known(value) : undefined),
        evalTest: (test) => {
            const value = known(test);
            return value === UNKNOWN_AT_GENERATION
                ? undefined
                : generationTruthy(value);
        },
        evalDeclare: (local, initializer) => {
            if (!initializer) return false;
            const value = known(initializer);
            if (value === UNKNOWN_AT_GENERATION)
                return !hasEffects(initializer, unwritten);
            bound.set(local, value);
            return true;
        },
    });
    if (!result) return UNKNOWN_AT_GENERATION;
    return result.returned ? result.value : undefined;
}

/**
 * Whether generation reads an approximated `Math` member's JavaScript
 * value (`foldMathCall`'s `formatted`): only into text JavaScript formats (a number's `toFixed`) or an
 * argument of a function it evaluates for a scalar; the exact members fold
 * everywhere.
 */
let formattedMath = false;
function withFormattedMath<T>(run: () => T): T {
    const outer = formattedMath;
    formattedMath = true;
    try {
        return run();
    } finally {
        formattedMath = outer;
    }
}

/** A receiver's value, formatted where a number method formats it (`withFormattedMath`). */
function receiverValue(
    receiver: IrExpression,
    name: string,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    return numberFormatOf(name)
        ? withFormattedMath(() => generationValue(receiver))
        : generationValue(receiver);
}

/**
 * A library call generation answers: a known number's or string's method (`knownMethodCall`),
 * `parseFloat` of a known string, and a read of a query a
 * `URLSearchParams` built from a known text holds (search-params.ts).
 */
function generationCall(
    call: IrExpression & { kind: "call" },
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (call.arguments.some((argument) => argument.spread))
        return UNKNOWN_AT_GENERATION;
    const knownReceiverCall = (
        receiverExpr: IrExpression,
        name: string,
    ): GenerationValue | typeof UNKNOWN_AT_GENERATION => {
        if (
            name !== "replace" &&
            name !== "replaceAll" &&
            name !== "toString" &&
            !numberFormatOf(name) &&
            !PURE_STRING_METHODS.has(name)
        )
            return UNKNOWN_AT_GENERATION;
        const receiver = receiverValue(receiverExpr, name);
        if (receiver === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
        const values = call.arguments.map((argument) =>
            generationValue(argument.value),
        );
        const first_ = call.arguments[0] && unview(call.arguments[0].value);
        const pattern =
            first_?.kind === "regexp" ? regExpOf(first_) : undefined;
        return knownMethodCall(receiver, name, values, pattern);
    };
    const called = programCallee(call);
    if (call.callee.kind === "method" && call.callee.receiver)
        return knownReceiverCall(call.callee.receiver, call.callee.name);
    if (called) {
        const format = holdsOnly(called.returnType, [
            "number",
            "string",
            "boolean",
        ]);
        const evalArg = (index: number) =>
            format
                ? withFormattedMath(() =>
                      generationValue(call.arguments[index]!.value),
                  )
                : generationValue(call.arguments[index]!.value);
        return returnedValue(called, call.arguments, evalArg);
    }
    if (call.callee.kind !== "intrinsic") return UNKNOWN_AT_GENERATION;
    const method = /^(?:Number|String)\.prototype\.(\w+)$/.exec(
        call.callee.name,
    );
    if (method && call.callee.receiver)
        return knownReceiverCall(call.callee.receiver, method[1]!);
    switch (call.callee.name) {
        case "Object.freeze": {
            if (call.arguments.length !== 1) return UNKNOWN_AT_GENERATION;
            const frozen = generationValue(call.arguments[0]!.value);
            if (isGenerationRecord(frozen)) frozenGenerationRecords.add(frozen);
            return frozen;
        }
        case "RegExp.prototype.test": {
            if (!call.callee.receiver || call.arguments.length !== 1)
                return UNKNOWN_AT_GENERATION;
            const raw = unview(call.callee.receiver);
            const receiver =
                raw.kind === "local" ? localInitializer(raw.local) : raw;
            if (!receiver || receiver.kind !== "regexp")
                return UNKNOWN_AT_GENERATION;
            const pattern = regExpOf(receiver);
            const first = generationValue(call.arguments[0]!.value);
            if (
                !pattern ||
                typeof first !== "string" ||
                pattern.global ||
                pattern.sticky
            )
                return UNKNOWN_AT_GENERATION;
            return pattern.test(first);
        }
        case "URLSearchParams.prototype.get":
        case "URLSearchParams.prototype.has": {
            const query =
                call.callee.receiver && generationQuery(call.callee.receiver);
            if (query === undefined || call.arguments.length === 0)
                return UNKNOWN_AT_GENERATION;
            const first = generationValue(call.arguments[0]!.value);
            if (typeof first !== "string") return UNKNOWN_AT_GENERATION;
            if (call.callee.name.endsWith(".get"))
                return call.arguments.length === 1
                    ? foldedSearchParamGet(query, first)
                    : UNKNOWN_AT_GENERATION;
            if (call.arguments.length === 1)
                return foldedSearchParamHas(query, first);
            if (call.arguments.length === 2) {
                const second = generationValue(call.arguments[1]!.value);
                return typeof second === "string"
                    ? foldedSearchParamHas(query, first, second)
                    : UNKNOWN_AT_GENERATION;
            }
            return UNKNOWN_AT_GENERATION;
        }
        default:
            return foldLibraryCall(
                call.callee.name,
                call.arguments.map((argument) => argument.value),
                generationValue,
                formattedMath,
            );
    }
}

/** A regular expression literal's object (a fresh one, as each evaluation makes); undefined for one generation cannot make. */
export function regExpOf(
    literal: IrExpression & { kind: "regexp" },
): RegExp | undefined {
    try {
        return new RegExp(literal.pattern, literal.flags);
    } catch {
        return undefined;
    }
}

/**
 * The text of the query a value is at generation: a `URLSearchParams`
 * built from a known string, or held by a local never reassigned.
 */
function generationQuery(expression: IrExpression): string | undefined {
    const read = unview(expression);
    const query = read.kind === "local" ? localInitializer(read.local) : read;
    const built = query && unview(query);
    if (
        built?.kind !== "new-intrinsic" ||
        built.name !== "URLSearchParams" ||
        built.arguments.length > 1 ||
        built.arguments.some((argument) => argument.spread)
    )
        return undefined;
    const [text] = built.arguments;
    if (!text) return "";
    const value = generationValue(text.value);
    return typeof value === "string" ? value : undefined;
}

/** The reads of a query object (`params.get(key)`) an expression makes. */
function queryReads(expression: IrExpression): IrExpression[] {
    const reads: IrExpression[] = [];
    walker((value) => {
        if (
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.name.startsWith("URLSearchParams.prototype.")
        )
            reads.push(value);
    }).expression(expression);
    return reads;
}

/** Whether a call's receiver and arguments run no code (`hasEffects`). */
function operandsRunNoCode(call: IrExpression, reads: AccessorReads): boolean {
    if (call.kind !== "call") return false;
    const receiver =
        call.callee.kind === "intrinsic" ? call.callee.receiver : undefined;
    return (
        (!receiver || !hasEffects(receiver, reads)) &&
        call.arguments.every((argument) => !hasEffects(argument.value, reads))
    );
}

/**
 * A module-relative asset helper's call (`moduleRelativeAssetHelper`)
 * against the module's own URL, its path a string generation knows, as the
 * package path it folds to (`moduleRelativeUrl`). Its
 * operands run no code (`hasEffects`): the fold drops their evaluation.
 * A helper no call reaches any more is absorbed, so emission spells none.
 */
function foldModuleRelativeAssets(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const reads = unwrittenCalls(program);
    let changed = false;
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "function" ||
                expression.arguments.length !== 2 ||
                expression.arguments.some((argument) => argument.spread)
            )
                return undefined;
            const declaration = expression.callee.function.declaration;
            const replacements = ts.isFunctionDeclaration(declaration)
                ? moduleRelativeAssetHelper(checker, declaration)
                : undefined;
            const [path, moduleUrl] = expression.arguments;
            if (!replacements || !isModuleUrl(moduleUrl!.value))
                return undefined;
            const text = hasEffects(path!.value, reads)
                ? undefined
                : generationValue(path!.value);
            const folded =
                typeof text === "string"
                    ? moduleRelativeUrl(text, replacements)
                    : undefined;
            if (folded === undefined) {
                // A directory generation knows, then a run-time name
                // (`./sounds/${name}`): the directory's URL, then the name,
                // which packaged directory fetches select by
                // (`packagedDirectory`).
                const template = unview(path!.value);
                const [head, tail, ...more] =
                    template.kind === "template" ? template.strings : [];
                const name =
                    template.kind === "template"
                        ? template.values[0]
                        : undefined;
                const directory =
                    head?.endsWith("/") &&
                    tail === "" &&
                    more.length === 0 &&
                    name
                        ? moduleRelativeUrl(head, replacements)
                        : undefined;
                if (directory === undefined || !name) return undefined;
                changed = true;
                return {
                    node: expression.node,
                    type: expression.type,
                    kind: "binary",
                    operator: "+",
                    left: {
                        node: expression.node,
                        type: expression.type,
                        kind: "constant",
                        value: directory,
                    },
                    right: name,
                };
            }
            const urls = moduleAssetUrls.get(program) ?? new Set<string>();
            moduleAssetUrls.set(program, urls.add(folded));
            changed = true;
            return {
                node: expression.node,
                type: expression.type,
                kind: "constant",
                value: folded,
            };
        });
    return changed;
}

/** A value through its views and the local, never reassigned, it initializes. */
export function heldValue(expression: IrExpression): IrExpression {
    const read = unview(expression);
    const initializer =
        read.kind === "local" && !read.local.reassigned
            ? localInitializer(read.local)
            : undefined;
    return initializer ? unview(initializer) : read;
}

/** An object URL created directly or held by a local that is never reassigned. */
export function objectUrlArgument(value: IrExpression | undefined): boolean {
    const call = value && heldValue(value);
    return (
        call?.kind === "call" &&
        call.callee.kind === "intrinsic" &&
        call.callee.name === "URL.createObjectURL"
    );
}

/** The URLs the module-relative asset helper's calls name, by program (`foldModuleRelativeAssets`). */
const moduleAssetUrls = new WeakMap<IrProgram, Set<string>>();

/**
 * The URLs the program's calls of the module-relative asset helper name
 * (`demoAssetUrl("./brdf.png", import.meta.url)`): the packaged files a
 * URL generation knows nothing of may select (`staticAssetUrlCandidates`).
 */
export function moduleRelativeAssetUrls(program: IrProgram): readonly string[] {
    return [...(moduleAssetUrls.get(program) ?? [])].sort();
}

/**
 * The frame yields the stage settled (`settleStatement`), by their await's
 * node: the promise each awaited, whose executor's functions go with it.
 */
const frameYields = new WeakMap<ts.Node, IrExpression>();

/** Whether a statement starts the engine: `startEngine(...)`, awaited or not. */
export function isEngineStartStatement(statement: IrStatement): boolean {
    if (statement.kind !== "expression") return false;
    const value = unview(statement.value);
    return (
        engineCallName(value.kind === "await" ? unview(value.value) : value) ===
        "startEngine"
    );
}

/**
 * Whether a statement is a frame yield the stage settled: nothing before
 * the frame loop exists, a cut of the `startEngine` continuation to the
 * next frame boundary after it (`BrowserErasure.isFrameYield`).
 */
export function isFrameYieldStatement(statement: IrStatement): boolean {
    return (
        statement.kind === "expression" &&
        statement.value.kind === "constant" &&
        frameYields.has(statement.value.node)
    );
}

/** The `loadGltf` arguments a packaged fetch's bytes fold to (`foldPackagedFetches`). */
const fetchedGltfData = new WeakSet<IrExpression>();

/** The `loadGltf` documents a glTF producer's run built (`foldGltfProducers`). */
const generatedGltfData = new WeakSet<IrExpression>();

/**
 * Whether a `loadGltf` argument is the `data:` URL of a document a glTF
 * producer built at generation (`foldGltfProducers`): raw data the pin
 * parses with no base URL.
 */
export function isGeneratedGltfData(expression: IrExpression): boolean {
    return generatedGltfData.has(expression);
}

/**
 * A call of a glTF producer (`gltfProducerShape`), run at generation,
 * closed: the
 * call is `loadGltf(engine, document)` over the `data:` URL its run built
 * (`isGeneratedGltfData`), and a producer no other call reaches goes.
 */
function foldGltfProducers(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const context = {
        checker,
        symbols: new CompilerSymbols(checker),
        fail: (node: ts.Node, message: string): never => refuse(node, message),
    };
    const documents = new Map<IrFunction, string | null>();
    const folded: IrExpression[] = [];
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "function"
            )
                return undefined;
            const producer = expression.callee.function;
            const shape = gltfProducerShape(context, producer.declaration);
            if (!shape) return undefined;
            const engine = expression.arguments[shape.engine];
            if (!engine || engine.spread || expression.arguments.length !== 1)
                return refuse(expression.node, gltfProducerCallRefusal(shape));
            let document = documents.get(producer);
            if (document === undefined) {
                document = producedGltfDocument(
                    shape,
                    expression.node,
                    context.fail,
                    (label) =>
                        executeApplicationFunction(
                            {
                                checker,
                                fail: context.fail,
                                foldEnclosing: () => undefined,
                                pinnedStandIn: gltfProducerStandIn,
                            },
                            shape.declaration,
                            [null],
                            label,
                        ),
                );
                documents.set(producer, document);
            }
            const data: IrExpression = {
                node: expression.node,
                type: checker.getStringType(),
                kind: "constant",
                value: document,
            };
            generatedGltfData.add(data);
            folded.push(expression);
            return {
                ...expression,
                callee: pinnedOperationCallee("loadGltf"),
                arguments: [engine, { value: data, spread: false }],
            };
        });
    dropUnreachedFunctions(program, folded);
    return folded.length > 0;
}

/** The videos the producers' folds bake (`foldVideoProducers`), by their `createBakedVideo` call. */
const bakedVideoCalls = new WeakMap<IrExpression, ExecutedVideoBake["video"]>();

/** The video a `createBakedVideo` call the engine stage made bakes (`foldVideoProducers`); undefined for another call. */
export function bakedVideoOf(
    call: IrExpression,
): ExecutedVideoBake["video"] | undefined {
    return bakedVideoCalls.get(call);
}

/**
 * A bounded video producer (`executedVideoFunctionShape`), run at
 * generation: its body becomes the video it returns, the frame generation
 * baked (`createBakedVideo`), held by the record it returns, whose method
 * writes the readyState the bake measured it to leave
 * (`setBakedVideoReadyState`). Awaiting nothing then, its awaits settle
 * (`settleAwaitedHelpers`); what only its old body called goes.
 */
function foldVideoProducers(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    let changed = false;
    for (const fn of [...program.functions]) {
        const shape = executedVideoFunctionShape(checker, fn.declaration);
        if (!shape) continue;
        const site =
            ts.isFunctionDeclaration(fn.declaration) && fn.declaration.name
                ? fn.declaration.name
                : fn.declaration;
        if (shape.refusal) refuse(site, shape.refusal);
        let bake: ExecutedVideoBake;
        try {
            bake = bakeExecutedVideoFunction(
                shape,
                findRepositoryRoot(dirname(resolve(shape.sourceFile.fileName))),
            );
        } catch (error) {
            return refuse(
                site,
                error instanceof Error ? error.message : String(error),
            );
        }
        // Its one top-level return (`singleReturnedExpression`, the shape's).
        const returned = fn.body.statements.find(
            (statement) => statement.kind === "return",
        );
        if (returned?.kind !== "return" || !returned.value)
            return refuse(
                site,
                "A video producer ends with the return of its video here.",
            );
        const operation = (
            name: string,
            args: readonly IrExpression[],
            type: ts.Type,
        ): IrExpression & { kind: "call" } =>
            pinnedOperationCall(returned.value!.node, type, name, args);
        const constant = (value: string | number): IrExpression => ({
            kind: "constant",
            node: returned.value!.node,
            type:
                typeof value === "string"
                    ? checker.getStringType()
                    : checker.getNumberType(),
            value,
        });
        const dropped: IrBlock = { statements: [...fn.body.statements] };
        const record = unview(returned.value);
        const field = (name: string): IrExpression | undefined =>
            record.kind === "object"
                ? record.fields[
                      record.layout.fields.findIndex(
                          (each) => each.name === name,
                      )
                  ]
                : undefined;
        const held =
            shape.member === undefined ? undefined : field(shape.member);
        const local = held && unview(held);
        if (shape.member !== undefined && local?.kind !== "local")
            return refuse(
                site,
                "A video producer's record holds its video in a local here.",
            );
        const video = operation(
            "createBakedVideo",
            [constant(shape.name)],
            local?.kind === "local" ? local.local.type : returned.value.type,
        );
        bakedVideoCalls.set(video, bake.video);
        if (local?.kind !== "local")
            fn.body.statements.splice(0, fn.body.statements.length, {
                kind: "return",
                value: video,
            });
        else {
            fn.body.statements.splice(
                0,
                fn.body.statements.length,
                { kind: "declare", local: local.local, initializer: video },
                returned,
            );
            fn.locals.splice(0, fn.locals.length, local.local);
        }
        if (shape.method !== undefined) {
            const method = field(shape.method);
            const closure = method && unview(method);
            if (closure?.kind !== "closure" || local?.kind !== "local")
                return refuse(
                    site,
                    "A video producer's record carries its method as a function literal here.",
                );
            const body = closure.function;
            body.body.statements.splice(0, body.body.statements.length, {
                kind: "expression",
                value: operation(
                    "setBakedVideoReadyState",
                    [
                        {
                            kind: "local",
                            node: returned.value.node,
                            type: local.local.type,
                            local: local.local,
                        },
                        constant(bake.methodReadyState!),
                    ],
                    checker.getVoidType(),
                ),
            });
            body.locals.splice(0, body.locals.length);
            body.captures.splice(0, body.captures.length, local.local);
        }
        dropUnreachedFunctions(program, [dropped]);
        changed = true;
    }
    return changed;
}

/** The JSON documents awaits of compressed documents fold to (`foldCompressedJson`). */
const decodedDocuments = new WeakMap<IrExpression, GenerationValue>();

/**
 * Whether a value is a JSON document generation decoded
 * (`foldCompressedJson`): only generation reads it, a run never.
 */
export function isDecodedDocument(expression: IrExpression): boolean {
    return decodedDocuments.has(expression);
}

/**
 * The objects and arrays of the decoded documents (`isDecodedDocument`),
 * nested ones included: no run reads them, so none changes, and
 * generation reads them wherever it knows a value is one.
 */
const documentObjects = new WeakSet<object>();

/** Records returned by `Object.freeze(...)` during generation evaluation. */
const frozenGenerationRecords = new WeakSet<object>();

/** Records a decoded document's objects (`documentObjects`). */
function recordDocumentObjects(value: GenerationValue): void {
    if (typeof value !== "object" || value === null) return;
    documentObjects.add(value);
    for (const member of Object.values(value)) recordDocumentObjects(member);
}

/**
 * A member of a decoded document's object or array (`documentObjects`),
 * a plain JSON value: its own, an array's `length`, undefined for a name
 * it lacks that no object has (`Object.prototype`'s).
 */
function documentMember(
    owner:
        | readonly GenerationValue[]
        | { readonly [key: string]: GenerationValue },
    name: string,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    if (isGenerationList(owner))
        return name === "length" ? owner.length : UNKNOWN_AT_GENERATION;
    return Object.hasOwn(owner, name)
        ? owner[name]
        : name in Object.prototype
          ? UNKNOWN_AT_GENERATION
          : undefined;
}

/** Whether generation knows a value as part of a decoded document (`documentObjects`). */
export function isDocumentPart(expression: IrExpression): boolean {
    const value = generationValue(expression);
    return (
        typeof value === "object" &&
        value !== null &&
        documentObjects.has(value)
    );
}

/**
 * An await of a compressed JSON document, decoded at generation: a call of a
 * gzip/base64 JSON decoder (`isGzipBase64JsonDecoder`) over a string
 * generation knows, its `then` of an input-name alias restorer
 * (`isInputNameAliasRestorer`), or a call without arguments of a function
 * returning one, or returning what it builds of documents
 * (`settledDocument`); and a pass over documents (`documentPass`). Each
 * becomes the document (`isDecodedDocument`), until none is left; a
 * function no other call reaches goes, and so does the declaration of a
 * local only what went read (the encoded text, the restorer's binding),
 * its initializer running no code.
 */
function foldCompressedJson(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const readBefore = localReads(program);
    const folded: IrExpression[] = [];
    const entryFile = program.entry.declaration.getSourceFile();
    const documentConstant = (
        expression: IrExpression,
        document: GenerationValue,
    ): IrExpression => {
        const value: IrExpression = {
            node: expression.node,
            type: expression.type,
            kind: "constant",
            value: undefined,
        };
        decodedDocuments.set(value, document);
        recordDocumentObjects(document);
        return value;
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const fn of program.functions)
            rewriteFunction(fn, (expression) => {
                const settled =
                    expression.kind === "await"
                        ? settledDocument(checker, expression.value)
                        : undefined;
                if (settled !== undefined && expression.kind === "await") {
                    folded.push(expression.value);
                    changed = true;
                    return documentConstant(expression, settled);
                }
                // No argument can hold a decoded object before the first
                // document folds. Earlier calls are revisited on the next pass.
                if (folded.length === 0) return undefined;
                const passed = documentPass(checker, entryFile, expression);
                if (passed === undefined) return undefined;
                folded.push(expression);
                changed = true;
                return documentConstant(expression, passed);
            });
        // What a fold replaced, locals were declared with.
        if (changed) recordLocalInitializers(program, checker);
    }
    if (folded.length === 0) return false;
    dropUnreachedFunctions(program, folded);
    const readAfter = localReads(program);
    const accessors = unwrittenCalls(program);
    const dropped = new Map<IrLocal, IrExpression | undefined>();
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (
                statement.kind !== "declare" ||
                !readBefore.has(statement.local) ||
                readAfter.has(statement.local) ||
                (statement.initializer &&
                    hasEffects(statement.initializer, accessors))
            )
                return undefined;
            dropped.set(statement.local, statement.initializer);
            return null;
        });
    // A closure captures a dropped local no more.
    for (const fn of program.functions) {
        const kept = fn.captures.filter((local) => !dropped.has(local));
        fn.captures.splice(0, fn.captures.length, ...kept);
    }
    dropUnreachedFunctions(
        program,
        [...dropped.values()].filter((value) => value !== undefined),
    );
    return true;
}

/** At most this many elements a loop over a decoded document unrolls into (`unrollDocumentLoops`). */
const MAX_UNROLLED_ELEMENTS = 256;

/** Whether a statement holds a jump (`break`, `continue`, `return`). */
function holdsJump(statement: IrStatement): boolean {
    let jumps = false;
    walker(
        () => undefined,
        (each) => {
            if (
                each.kind === "break" ||
                each.kind === "continue" ||
                each.kind === "return"
            )
                jumps = true;
        },
    ).block({ statements: [statement] });
    return jumps;
}

/** One element's statements of an unrolled loop, and the jump that ended them. */
interface FoldedIteration {
    readonly statements: IrStatement[];
    readonly jump?: "break" | "continue";
}

/**
 * A loop body's statements for one element (`unrollDocumentLoops`,
 * `unrollLiteralForEach`), with generation's values: the locals of
 * `bound` at their values (the loop's local at the element, a callback's
 * index), each of `literals` at its literal (a callback's element, its
 * reads the literal's fields, `literalRead`), each local the body declares
 * at the value generation knows of its initializer (its declaration gone),
 * each primitive generation knows a constant, each test it settles its
 * branch alone, and the loop's own unlabeled `continue` or `break` (with
 * `returns`, a callback's bare `return`) the end of the element's
 * statements. Undefined where a local generation bound is still read, a
 * jump stands under a test it does not settle or in a `try`, or the body
 * holds another `return` or a statement other than an expression, a
 * declaration, an `if`, a block, a `try` or a `throw`.
 */
function foldIteration(
    body: IrBlock,
    known: ReadonlyMap<IrLocal, GenerationValue>,
    literals: ReadonlyMap<IrLocal, IrExpression> = new Map(),
    returns = false,
): FoldedIteration | undefined {
    const bound = new Map(known);
    const boundLiterals = new Map(literals);
    const held = <T>(run: () => T): T =>
        withPathValues(bound, run, boundLiterals);
    // A read of a literal's field is that field's expression.
    const literalField = (each: IrExpression): IrExpression | undefined => {
        if (boundLiterals.size === 0) return undefined;
        const read = unview(each);
        const object =
            read.kind === "property" || read.kind === "element"
                ? unview(read.object)
                : undefined;
        return object?.kind === "local" && boundLiterals.has(object.local)
            ? held(() => literalRead(read))
            : undefined;
    };
    const primitive = (
        value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    ): value is Exclude<GenerationValue, object> | null =>
        value === null ||
        (value !== UNKNOWN_AT_GENERATION && typeof value !== "object");
    const rewrite = rewriter((each) => {
        const value = generationValue(each);
        if (primitive(value))
            return {
                node: each.node,
                type: each.type,
                kind: "constant",
                value,
            };
        const field = literalField(each);
        if (field) return field;
        if (each.kind === "local" && boundLiterals.has(each.local))
            return boundLiterals.get(each.local);
        if (each.kind === "array" && each.elements.some((el) => el.spread)) {
            const elements: {
                readonly spread: boolean;
                readonly value: IrExpression;
            }[] = [];
            let flattened = false;
            for (const el of each.elements) {
                const folded = fold(el.value);
                const inner = unview(folded);
                if (
                    el.spread &&
                    inner.kind === "array" &&
                    !inner.elements.some((child) => child.spread)
                ) {
                    elements.push(...inner.elements);
                    flattened = true;
                } else {
                    elements.push({ spread: el.spread, value: folded });
                }
            }
            if (flattened) return { ...each, elements };
        }
        // Each call is the element's own, a creation the engine reach
        // walks once per element.
        return each.kind === "call" ? copiedCall(each, fold) : undefined;
    });
    const fold = (value: IrExpression): IrExpression =>
        held(() => rewrite.expression(value));
    const branch = (block: IrBlock): IrBlock | undefined => {
        const folded = statements(block.statements);
        return folded && !folded.jump
            ? { statements: folded.statements }
            : undefined;
    };
    const statement = (each: IrStatement): FoldedIteration | undefined => {
        switch (each.kind) {
            case "expression":
            case "throw":
                return { statements: [{ ...each, value: fold(each.value) }] };
            case "declare": {
                const init =
                    each.initializer && !each.local.reassigned
                        ? unview(each.initializer)
                        : undefined;
                if (init?.kind === "local" && boundLiterals.has(init.local)) {
                    boundLiterals.set(
                        each.local,
                        boundLiterals.get(init.local)!,
                    );
                    return { statements: [] };
                }
                const field = init && literalField(init);
                if (
                    field &&
                    (field.kind === "object" || field.kind === "array")
                ) {
                    boundLiterals.set(each.local, field);
                    return { statements: [] };
                }
                const value =
                    each.initializer && !each.local.reassigned
                        ? held(() => generationValue(each.initializer!))
                        : UNKNOWN_AT_GENERATION;
                if (value !== UNKNOWN_AT_GENERATION) {
                    bound.set(each.local, value);
                    return { statements: [] };
                }
                return {
                    statements: [
                        {
                            ...each,
                            ...(each.initializer && {
                                initializer: fold(each.initializer),
                            }),
                        },
                    ],
                };
            }
            case "block": {
                const inner = statements(each.body.statements);
                return (
                    inner && {
                        ...inner,
                        statements: [
                            {
                                kind: "block",
                                body: { statements: inner.statements },
                            },
                        ],
                    }
                );
            }
            case "if": {
                const test = held(() => generationValue(each.test));
                if (test !== UNKNOWN_AT_GENERATION) {
                    const taken = generationTruthy(test)
                        ? each.then
                        : each.otherwise;
                    const inner = statements(taken?.statements ?? []);
                    return (
                        inner && {
                            ...inner,
                            statements:
                                inner.statements.length > 0
                                    ? [
                                          {
                                              kind: "block",
                                              body: {
                                                  statements: inner.statements,
                                              },
                                          },
                                      ]
                                    : [],
                        }
                    );
                }
                if (holdsJump(each)) return undefined;
                const then = branch(each.then);
                const otherwise = each.otherwise && branch(each.otherwise);
                if (!then || (each.otherwise && !otherwise)) return undefined;
                return {
                    statements: [
                        {
                            ...each,
                            test: fold(each.test),
                            then,
                            ...(otherwise && { otherwise }),
                        },
                    ],
                };
            }
            case "try": {
                if (holdsJump(each)) return undefined;
                const body_ = branch(each.body);
                const handler = each.handler && branch(each.handler);
                const finalizer = each.finalizer && branch(each.finalizer);
                if (
                    !body_ ||
                    (each.handler && !handler) ||
                    (each.finalizer && !finalizer)
                )
                    return undefined;
                return {
                    statements: [
                        {
                            ...each,
                            body: body_,
                            ...(handler && { handler }),
                            ...(finalizer && { finalizer }),
                        },
                    ],
                };
            }
            case "break":
            case "continue":
                return each.label === undefined
                    ? { statements: [], jump: each.kind }
                    : undefined;
            case "return":
                return returns && !each.value
                    ? { statements: [], jump: "continue" }
                    : undefined;
            default:
                return undefined;
        }
    };
    const statements = (
        list: readonly IrStatement[],
    ): FoldedIteration | undefined => {
        const kept: IrStatement[] = [];
        for (const each of list) {
            const folded = statement(each);
            if (!folded) return undefined;
            kept.push(...folded.statements);
            if (folded.jump) return { statements: kept, jump: folded.jump };
        }
        return { statements: kept };
    };
    const folded = statements(body.statements);
    if (!folded) return undefined;
    let unfolded = false;
    walker((each) => {
        if (
            each.kind === "local" &&
            (bound.has(each.local) || literals.has(each.local))
        )
            unfolded = true;
    }).block({ statements: folded.statements });
    return unfolded ? undefined : folded;
}

/**
 * Each `for...of` over a list a decoded document holds, which no run
 * reads: unrolled at generation, into one block per element of its body as generation knows
 * it there (`foldIteration`), an element a jump leaves before anything
 * runs leaving none. A loop it cannot unroll stays, and a run reading the
 * document refuses. What only such a loop read goes after: a declaration
 * of a local its initializer runs no code for, and a parameter's argument,
 * which each call passes undefined instead. Whether a loop unrolled.
 */
function unrollDocumentLoops(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const readBefore = localReads(program);
    let unrolled = false;
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (
                statement.kind !== "for-of" ||
                statement.await ||
                statement.local.reassigned
            )
                return undefined;
            const elements = generationValue(statement.iterable);
            if (
                !isGenerationList(elements) ||
                !documentObjects.has(elements) ||
                elements.length > MAX_UNROLLED_ELEMENTS
            )
                return undefined;
            const blocks: IrStatement[] = [];
            for (const element of elements) {
                const folded = foldIteration(
                    statement.body,
                    new Map([[statement.local, element]]),
                );
                if (!folded) return undefined;
                if (folded.statements.length > 0)
                    blocks.push({
                        kind: "block",
                        body: { statements: folded.statements },
                    });
                if (folded.jump === "break") break;
            }
            unrolled = true;
            return { kind: "block", body: { statements: blocks } };
        });
    if (!unrolled) return false;
    const readAfter = localReads(program);
    const accessors = unwrittenCalls(program);
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) =>
            statement.kind === "declare" &&
            readBefore.has(statement.local) &&
            !readAfter.has(statement.local) &&
            statement.initializer &&
            isDocumentPart(statement.initializer) &&
            !hasEffects(statement.initializer, accessors)
                ? null
                : undefined,
        );
    dropUnreadArguments(program, checker, readBefore, isDocumentPart);
    return true;
}

const PARTICLE_SET_BUILDERS = new Set([
    "buildNodeParticleSet",
    "buildNodeParticleSetWithBlendModes",
    "buildNodeParticleSetWithFlowMaps",
    "buildNodeParticleSetWithNoiseTextures",
]);

/**
 * Number of particle systems a `buildNodeParticleSet*` initializer produces,
 * parsed through the pinned `parseNodeParticleSource` when its graph document
 * is known at generation.
 */
function particleSetSystemCount(
    initializer: IrExpression,
    checker: ts.TypeChecker,
): number | undefined {
    const build = awaitedValue(initializer);
    const buildName = engineCallName(build);
    if (
        build.kind !== "call" ||
        !buildName ||
        !PARTICLE_SET_BUILDERS.has(buildName)
    )
        return undefined;
    const graphArg = build.arguments[2];
    if (!graphArg || graphArg.spread) return undefined;
    let parsed = awaitedValue(graphArg.value);
    if (
        parsed.kind === "call" &&
        engineCallName(parsed) === "normalizeNodeParticleGraph" &&
        parsed.arguments[0] &&
        !parsed.arguments[0].spread
    )
        parsed = awaitedValue(parsed.arguments[0].value);
    if (
        parsed.kind !== "call" ||
        engineCallName(parsed) !== "parseNodeParticleSource" ||
        !parsed.arguments[0] ||
        parsed.arguments[0].spread
    )
        return undefined;
    const source = parsed.arguments[0].value;
    let document: unknown = generationDocument(source);
    if (document === UNKNOWN_AT_GENERATION) {
        const read = unview(source);
        if (
            read.kind !== "call" ||
            read.callee.kind !== "function" ||
            read.arguments.some((each) => each.spread) ||
            !ts.isFunctionDeclaration(read.callee.function.declaration)
        )
            return undefined;
        const args: (ExecutedArgument | undefined)[] = [];
        for (const each of read.arguments) {
            const value = generationValue(each.value);
            if (value === UNKNOWN_AT_GENERATION) return undefined;
            if (value === undefined) {
                args.push(undefined);
                continue;
            }
            const crossed = jsonArgument(value);
            if (!crossed) return undefined;
            args.push(crossed.argument);
        }
        document = executeApplicationFunction(
            { ...closedRunContext(checker), readOnlyArguments: true },
            read.callee.function.declaration,
            args,
            read.callee.function.declaration.name?.text ??
                "Node particle graph",
        );
    } else if (typeof document === "string") {
        document = JSON.parse(document);
    }
    if (typeof document !== "object" || document === null) return undefined;
    return parseNodeParticleSource(document).systemBlockIds.length;
}

/** What an expression awaits, or itself: an await the entry wrapper settled is its value already. */
function awaitedValue(value: IrExpression): IrExpression {
    const read = unview(value);
    return read.kind === "await" ? unview(read.value) : read;
}

/**
 * Each `for...of` over `set.systems` for a generation-known node-particle set:
 * unrolled into one block per system (`const system_i = set.systems[i]; ...`)
 * so generation simulation steps and per-system billboard calls reach each
 * system individually.
 */
function unrollParticleSystemLoops(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    let nextId = freshLocalId(program);
    const counts = new Map<IrLocal, number | undefined>();
    const countOf = (local: IrLocal): number | undefined => {
        if (counts.has(local)) return counts.get(local);
        const init = !local.reassigned ? localInitializer(local) : undefined;
        const count = init ? particleSetSystemCount(init, checker) : undefined;
        counts.set(local, count);
        return count;
    };
    let unrolled = false;
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (
                statement.kind !== "for-of" ||
                statement.await ||
                statement.local.reassigned ||
                statement.body.statements.some(holdsJump)
            )
                return undefined;
            const iterable = unview(statement.iterable);
            if (iterable.kind !== "property" || iterable.name !== "systems")
                return undefined;
            const owner = unview(iterable.object);
            if (owner.kind !== "local") return undefined;
            const count = countOf(owner.local);
            if (count === undefined || count > MAX_UNROLLED_ELEMENTS)
                return undefined;
            const declaredInside = new Set<IrLocal>();
            walker(
                () => undefined,
                (each) => {
                    if (
                        each.kind === "declare" ||
                        each.kind === "for-of" ||
                        each.kind === "for-in"
                    )
                        declaredInside.add(each.local);
                    else if (each.kind === "try" && each.catchLocal)
                        declaredInside.add(each.catchLocal);
                },
            ).block(statement.body);
            const fresh: IrLocal[] = [];
            const blocks: IrStatement[] = [];
            for (let index = 0; index < count; index++) {
                const iterLocal: IrLocal = {
                    ...statement.local,
                    id: nextId++,
                    function: fn,
                    captured: false,
                };
                fresh.push(iterLocal);
                const init: IrStatement = {
                    kind: "declare",
                    local: iterLocal,
                    initializer: {
                        kind: "element",
                        object: statement.iterable,
                        index: {
                            kind: "constant",
                            value: index,
                            type: checker.getNumberType(),
                            node: statement.iterable.node,
                        },
                        optional: false,
                        type: statement.local.type,
                        node: statement.iterable.node,
                    },
                };
                const moved = ownedStatements(
                    statement.body.statements,
                    fn,
                    (local) => {
                        if (local === statement.local) return iterLocal;
                        if (!declaredInside.has(local)) return local;
                        const own: IrLocal = {
                            ...local,
                            id: nextId++,
                            function: fn,
                            captured: false,
                        };
                        fresh.push(own);
                        return own;
                    },
                );
                if (!moved) return undefined;
                blocks.push({
                    kind: "block",
                    body: { statements: [init, ...moved] },
                });
            }
            fn.locals.push(...fresh);
            unrolled = true;
            return { kind: "block", body: { statements: blocks } };
        });
    return unrolled;
}

/**
 * Each argument a direct call passes a parameter `readBefore` held a read
 * of and nothing reads any more, where `droppable` says its evaluation
 * runs no code: undefined in its place, so what only it reached goes.
 */
function dropUnreadArguments(
    program: IrProgram,
    checker: ts.TypeChecker,
    readBefore: ReadonlySet<IrLocal>,
    droppable: (argument: IrExpression) => boolean,
): void {
    const readLast = localReads(program);
    const unread = (local: IrLocal) =>
        readBefore.has(local) && !readLast.has(local);
    for (const [fn, calls] of directCalls(program)) {
        const dropped = fn.parameters.flatMap((parameter, index) =>
            !parameter.rest && unread(parameter.local) ? [index] : [],
        );
        if (dropped.length === 0) continue;
        const sites = new Set(calls);
        for (const caller of program.functions)
            rewriteFunction(caller, (expression) =>
                sites.has(expression) && expression.kind === "call"
                    ? {
                          ...expression,
                          arguments: expression.arguments.map(
                              (argument, index) =>
                                  dropped.includes(index) &&
                                  !argument.spread &&
                                  droppable(argument.value)
                                      ? {
                                            spread: false,
                                            value: {
                                                node: argument.value.node,
                                                type: checker.getUndefinedType(),
                                                kind: "constant" as const,
                                                value: undefined,
                                            },
                                        }
                                      : argument,
                          ),
                      }
                    : undefined,
            );
    }
}

/**
 * Each `list.forEach(callback)` statement over a read-only array literal
 * (`literalElements`) whose callback (`iterationElementTaker`), an arrow
 * function holding no function of its own, reaches an engine operation:
 * unrolled at generation (`staticIterationCall`), into one block per element of the callback's body
 * as generation knows it there (`foldIteration`): its element at the
 * element's literal, its index at the element's, a bare `return` the end of
 * the element's statements, each local it declares a fresh local of the
 * caller's. Each element's operations are then expressions of their own,
 * which the engine reach walks in run order. A call it cannot unroll stays.
 * Whether one unrolled.
 */
function unrollLiteralForEach(program: IrProgram): boolean {
    let nextId = freshLocalId(program);
    const unrolled: { call: IrExpression; from: IrFunction }[] = [];
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "expression") return undefined;
            const call = statement.value;
            const taker = iterationElementTaker(call, "forEach");
            const closure =
                taker && call.kind === "call"
                    ? unview(call.arguments[0]!.value)
                    : undefined;
            if (!taker || closure?.kind !== "closure") return undefined;
            const callback = closure.function;
            const elements = literalElements(taker.receiver);
            if (
                !elements ||
                elements.length > MAX_UNROLLED_ELEMENTS ||
                callback.async ||
                callback.generator ||
                !ts.isArrowFunction(callback.declaration) ||
                holdsFunction(callback) ||
                !reachesEngineOperation(callback)
            )
                return undefined;
            const [, index] = callback.parameters;
            const fresh: IrLocal[] = [];
            const blocks: IrStatement[] = [];
            for (const [at, element] of elements.entries()) {
                const folded = foldIteration(
                    callback.body,
                    new Map(index ? [[index.local, at]] : []),
                    new Map([[taker.element, element]]),
                    true,
                );
                const moved =
                    folded &&
                    movedStatements(
                        folded.statements,
                        callback,
                        fn,
                        () => nextId++,
                    );
                if (!moved) return undefined;
                fresh.push(...moved.locals);
                if (moved.statements.length > 0)
                    blocks.push({
                        kind: "block",
                        body: { statements: moved.statements },
                    });
            }
            fn.locals.push(...fresh);
            unrolled.push({ call, from: callback });
            return { kind: "block", body: { statements: blocks } };
        });
    dropInlined(program, unrolled);
    return unrolled.length > 0;
}

/**
 * Each `list.map(callback)` over a read-only array literal
 * (`literalElements`) whose callback (`iterationElementTaker`), an arrow
 * function holding no function of its own and returning one value, the
 * declarations before it ones generation folds (a destructured element's
 * parts), reaches an engine operation: unrolled at generation
 * (`staticIterationCall`), into
 * the array literal of each element's value as generation knows it there
 * (`foldIteration`), each call in it the element's own. Each element's
 * operations are then expressions of their own (an awaited
 * `Promise.all`'s, which `inlineHelpers` takes per call). An async
 * callback's, where an async function's awaited `Promise.all` takes the
 * list: each element the call of an async function of its own whose body
 * returns the element's value, started in order as the callback's calls
 * are, so that each element's awaits wait together. A call it cannot
 * unroll stays.
 * Whether one unrolled.
 */
function unrollLiteralMap(program: IrProgram): boolean {
    let nextId = freshLocalId(program);
    let nextFunctionId = freshFunctionId(program.functions);
    const unrolled: { call: IrExpression; from: IrFunction }[] = [];
    // The lists an async function's awaited or returned `Promise.all` takes whole.
    const awaitedLists = new Set<IrExpression>();
    const recordPromiseAllList = (
        candidate: IrExpression | undefined,
    ): void => {
        const all = candidate && unview(candidate);
        const [list] =
            all?.kind === "call" &&
            all.callee.kind === "intrinsic" &&
            all.callee.name === "Promise.all" &&
            all.arguments.length === 1
                ? all.arguments
                : [];
        if (list && !list.spread) awaitedLists.add(unview(list.value));
    };
    for (const fn of program.functions)
        if (fn.async)
            walkFunction(
                fn,
                (expression) => {
                    const awaited = unview(expression);
                    if (awaited.kind === "await")
                        recordPromiseAllList(awaited.value);
                },
                (statement) => {
                    if (statement.kind === "return" && statement.value)
                        recordPromiseAllList(statement.value);
                },
            );
    for (const fn of program.functions)
        rewriteFunction(fn, (call) => {
            const taker = iterationElementTaker(call, "map");
            const closure =
                taker && call.kind === "call"
                    ? unview(call.arguments[0]!.value)
                    : undefined;
            if (!taker || call.kind !== "call" || closure?.kind !== "closure")
                return undefined;
            const callback = closure.function;
            const elements = literalElements(taker.receiver);
            const only = returnedLast(callback);
            if (
                !elements ||
                elements.length > MAX_UNROLLED_ELEMENTS ||
                (callback.async && !awaitedLists.has(call)) ||
                callback.generator ||
                !ts.isArrowFunction(callback.declaration) ||
                holdsFunction(callback) ||
                !reachesEngineOperation(callback) ||
                !only
            )
                return undefined;
            const [, index] = callback.parameters;
            const outerScope = new Set([
                ...fn.locals,
                ...fn.parameters.map((parameter) => parameter.local),
                ...fn.captures,
            ]);
            const fresh: IrLocal[] = [];
            const values: IrExpression[] = [];
            const made: IrFunction[] = [];
            for (const [at, element] of elements.entries()) {
                const folded = foldIteration(
                    {
                        statements: [
                            ...only.before,
                            { kind: "expression", value: only.returned },
                        ],
                    },
                    new Map(index ? [[index.local, at]] : []),
                    new Map([[taker.element, element]]),
                );
                // An async or multi-statement callback's element runs in a
                // function of its own.
                const needsFunction = callback.async || only.before.length > 0;
                const elementCaptures = [...callback.captures];
                if (needsFunction) {
                    walker((read) => {
                        if (
                            read.kind === "local" &&
                            outerScope.has(read.local) &&
                            !elementCaptures.includes(read.local)
                        )
                            elementCaptures.push(read.local);
                    }).expression(element);
                }
                const into: IrFunction = needsFunction
                    ? {
                          ...callback,
                          id: nextFunctionId++,
                          parameters: [],
                          locals: [],
                          captures: elementCaptures,
                          body: { statements: [] },
                      }
                    : fn;
                const moved =
                    folded &&
                    !folded.jump &&
                    movedStatements(
                        folded.statements,
                        callback,
                        into,
                        () => nextId++,
                    );
                const last = moved ? moved.statements.at(-1) : undefined;
                if (
                    !moved ||
                    moved.statements.length === 0 ||
                    (!needsFunction && moved.statements.length !== 1) ||
                    last?.kind !== "expression"
                )
                    return undefined;
                if (into === fn) {
                    fresh.push(...moved.locals);
                    values.push(last.value);
                    continue;
                }
                into.locals.push(...moved.locals);
                into.body.statements.push(...moved.statements.slice(0, -1), {
                    kind: "return",
                    value: last.value,
                });
                made.push(into);
                values.push({
                    node: last.value.node,
                    type: callback.returnType,
                    kind: "call",
                    callee: {
                        kind: "value",
                        value: { ...closure, kind: "closure", function: into },
                    },
                    arguments: [],
                    optional: false,
                });
            }
            for (const each of made) {
                for (const local of each.captures) {
                    if (local.function !== each) local.captured = true;
                }
            }
            fn.locals.push(...fresh);
            program.functions = [...program.functions, ...made];
            unrolled.push({ call, from: callback });
            return {
                node: call.node,
                type: call.type,
                kind: "array",
                elements: values.map((value) => ({ spread: false, value })),
            };
        });
    dropInlined(program, unrolled);
    return unrolled.length > 0;
}

/**
 * The calls of program helpers called at two sites or more that the
 * engine reach follows no record through, inlined at each call site: each
 * call's operations are then
 * expressions of its own, which the reach walks and emission spells per
 * call.
 * - A call that is a statement or a declaration's value, of a helper
 *   passing or returning a record of engine objects (`holdsEngineRecord`),
 *   returning an engine object (each call's its own, which the caller may
 *   deform or dress apart), loading a texture whose URL a parameter names
 *   (`preparesFromParameters`), or copying a parameter onto an object
 *   (`assignsParameter`, whose calls inside a statement are declared
 *   first, `hoistCalls`):
 *   each argument a fresh local of the caller declared at its parameter's
 *   place in order (of the argument's type where nothing reassigns it),
 *   or, for a local of the caller both leave unreassigned, that local,
 *   the helper's straight-line body moved in (`movedStatements`), its
 *   final `return` the value the declaration takes (or a statement where
 *   none does), all in the caller's own block. An async helper's call
 *   is inlined where it is awaited and returns no promise: its awaits
 *   run in the caller's, the awaited value the one it returns.
 * - A call that is a field of an object literal, of a helper whose body is
 *   one `return` of an engine object, every argument a constant or a local
 *   never reassigned: that value, each parameter read as its argument,
 *   each call in it its own (`copiedCall`).
 * A helper that holds a function or reads `this` stays called. To a
 * fixpoint: an inlined body's own calls are inlined in turn. Whether one was.
 */
function inlineHelpers(program: IrProgram, checker: ts.TypeChecker): boolean {
    let nextId = freshLocalId(program);
    const reads = unwrittenCalls(program);
    const inlined: { call: IrExpression; from: IrFunction }[] = [];
    for (let pass = 0, grew = true; grew && pass < MAX_INLINE_PASSES; pass++) {
        grew = false;
        const sites = new Map<IrFunction, number>();
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "call" &&
                    expression.callee.kind === "function"
                )
                    sites.set(
                        expression.callee.function,
                        (sites.get(expression.callee.function) ?? 0) + 1,
                    );
            });
        // Whether a helper copies a parameter onto an object, once per pass.
        const assigns = new Map<IrFunction, boolean>();
        const copies = (fn: IrFunction): boolean => {
            let known = assigns.get(fn);
            if (known === undefined)
                assigns.set(fn, (known = assignsParameter(fn)));
            return known;
        };
        // Whether a helper passes a parameter directly to `createShaderMaterial`,
        // once per pass (so wrappers like `createSilhouetteMaterial(options)`
        // inline all call sites including the last, and from `return` statements).
        const forwardsShader = new Map<IrFunction, boolean>();
        const forwards = (fn: IrFunction): boolean => {
            let known = forwardsShader.get(fn);
            if (known === undefined)
                forwardsShader.set(fn, (known = forwardsShaderOptions(fn)));
            return known;
        };
        const forwardingShader = (call: IrExpression | undefined): boolean =>
            call?.kind === "call" &&
            call.callee.kind === "function" &&
            forwards(call.callee.function);
        // An async helper only where its call is awaited, handing back no
        // promise: its awaits then run in the caller's, the awaited value
        // the one it returns.
        const helperOf = (
            call: IrExpression | undefined,
            caller: IrFunction,
            carries: (type: ts.Type) => boolean,
            awaited = false,
        ): IrFunction | undefined => {
            const helper =
                call?.kind === "call" &&
                call.callee.kind === "function" &&
                !call.arguments.some((argument) => argument.spread)
                    ? call.callee.function
                    : undefined;
            return helper &&
                helper !== caller &&
                (helper.async ? awaited : !awaited) &&
                // A copying or shader-options-forwarding helper's last call too:
                // its argument is the literal its stores/creation spell.
                ((sites.get(helper) ?? 0) > 1 ||
                    copies(helper) ||
                    forwards(helper)) &&
                call?.kind === "call" &&
                passesEach(call, helper) &&
                inlinedHelper(
                    helper,
                    helper.async
                        ? (type) =>
                              carries(checker.getAwaitedType(type) ?? type)
                        : carries,
                )
                ? helper
                : undefined;
        };
        // Each parameter its argument, or its default where the call
        // passes none; an argument that may be undefined would choose.
        const passesEach = (
            call: IrExpression & { kind: "call" },
            helper: IrFunction,
        ): boolean =>
            call.arguments.length <= helper.parameters.length &&
            helper.parameters.every((parameter, index) => {
                const passed = call.arguments[index];
                return passed
                    ? !parameter.initializer ||
                          !admitsUndefined(passed.value.type)
                    : true;
            });
        const records = (type: ts.Type) => holdsEngineRecord(type, checker);
        const engineObject = (type: ts.Type) =>
            engineHandleKind(checker.getNonNullableType(type)) !== undefined;
        // A helper a statement's call inlines: one carrying records,
        // preparing an operation's argument from a parameter, or copying a
        // parameter onto an object (`assignsParameter`).
        const assigning = (call: IrExpression | undefined): boolean =>
            call?.kind === "call" &&
            call.callee.kind === "function" &&
            copies(call.callee.function);
        const statementHelper = (
            call: IrExpression | undefined,
            caller: IrFunction,
            awaited: boolean,
        ): IrFunction | undefined =>
            helperOf(call, caller, records, awaited) ??
            (call?.kind === "call" &&
            call.callee.kind === "function" &&
            (preparesFromParameters(call.callee.function) ||
                assigning(call) ||
                engineObject(
                    awaited
                        ? (checker.getAwaitedType(
                              call.callee.function.returnType,
                          ) ?? call.callee.function.returnType)
                        : call.callee.function.returnType,
                ))
                ? helperOf(call, caller, () => true, awaited)
                : undefined);
        let running: Set<IrFunction> | undefined;
        for (const fn of program.functions) {
            // A copying helper's call inside a statement, its own
            // declaration first, which the statement then reads.
            const hoisted = hoistCalls(
                fn,
                (call) =>
                    (assigning(call) || forwardingShader(call)) &&
                    statementHelper(call, fn, false) !== undefined,
                () => nextId++,
                reads,
            );
            if (hoisted) grew = true;
            rewriteBlocks(fn.body, (statement) => {
                // An array literal, or an awaited `Promise.all` of one, one
                // of whose elements such a call is: each element a
                // declaration of its own in order (an ordered setup input),
                // awaited where
                // the `Promise.all` awaits it (a settled helper's call
                // completes); the value the array of them.
                const whole =
                    statement.kind === "expression"
                        ? statement.value
                        : statement.kind === "declare"
                          ? statement.initializer
                          : undefined;
                const literal = whole && unview(whole);
                const awaitedList = whole && awaitedPromiseAll(whole);
                const list =
                    awaitedList ??
                    (literal?.kind === "array" &&
                    !literal.elements.some((element) => element.spread)
                        ? literal
                        : undefined);
                if (
                    whole &&
                    list &&
                    list.elements.some((element) => {
                        const value = unview(element.value);
                        const asyncCall =
                            awaitedList !== undefined &&
                            value.kind === "call" &&
                            value.callee.kind === "function" &&
                            value.callee.function.async;
                        // An asynchronous function running engine
                        // operations is that input too.
                        return (
                            statementHelper(value, fn, asyncCall) !==
                                undefined ||
                            (asyncCall &&
                                value.kind === "call" &&
                                value.callee.kind === "function" &&
                                (running ??=
                                    functionsRunningEngine(program)).has(
                                    value.callee.function,
                                ))
                        );
                    })
                ) {
                    const temporaries = list.elements.map((element) => {
                        const value = unview(element.value);
                        const settled =
                            !awaitedList ||
                            (value.kind === "call" &&
                                value.callee.kind === "function" &&
                                settledHelpers.has(value.callee.function));
                        const type = settled
                            ? element.value.type
                            : (checker.getAwaitedType(element.value.type) ??
                              element.value.type);
                        const local: IrLocal = {
                            id: nextId++,
                            name: "element",
                            type,
                            declaration: element.value.node,
                            function: fn,
                            captured: false,
                            reassigned: false,
                        };
                        return {
                            local,
                            initializer: settled
                                ? element.value
                                : {
                                      node: element.value.node,
                                      type,
                                      kind: "await" as const,
                                      value: element.value,
                                  },
                        };
                    });
                    fn.locals.push(...temporaries.map(({ local }) => local));
                    const results: IrExpression = {
                        ...list,
                        type: whole.type,
                        elements: temporaries.map(({ local, initializer }) => ({
                            spread: false,
                            value: {
                                node: initializer.node,
                                type: local.type,
                                kind: "local" as const,
                                local,
                            },
                        })),
                    };
                    grew = true;
                    return [
                        ...temporaries.map(
                            ({ local, initializer }): IrStatement => ({
                                kind: "declare",
                                local,
                                initializer,
                            }),
                        ),
                        statement.kind === "declare"
                            ? { ...statement, initializer: results }
                            : { kind: "expression", value: results },
                    ];
                }
                const value =
                    statement.kind === "expression"
                        ? unview(statement.value)
                        : statement.kind === "declare" && statement.initializer
                          ? unview(statement.initializer)
                          : undefined;
                const awaited = value?.kind === "await";
                const call = awaited ? unview(value.value) : value;
                const helper = statementHelper(call, fn, awaited);
                if (!helper || call?.kind !== "call") return undefined;
                const last = returnedLast(helper);
                // An async helper returning a promise: the caller's await
                // waits on that promise.
                const returned =
                    last && helper.async && returnsPromise(helper, checker)
                        ? {
                              node: last.returned.node,
                              type:
                                  checker.getAwaitedType(last.returned.type) ??
                                  last.returned.type,
                              kind: "await" as const,
                              value: last.returned,
                          }
                        : last?.returned;
                // A parameter nothing reassigns, passed a local of the
                // caller nothing reassigns: that local itself, so the moved
                // body reads what the caller holds, no alias between.
                const bound = new Map(
                    helper.parameters.flatMap((parameter, index) => {
                        const passed = call.arguments[index]?.value;
                        return !parameter.local.reassigned &&
                            passed?.kind === "local" &&
                            !passed.local.reassigned
                            ? [[parameter.local, passed.local] as const]
                            : [];
                    }),
                );
                const statements: IrStatement[] = [
                    ...helper.parameters.flatMap(
                        (parameter, index): IrStatement[] => {
                            if (bound.has(parameter.local)) return [];
                            const initializer =
                                call.arguments[index]?.value ??
                                parameter.initializer;
                            return [
                                initializer
                                    ? {
                                          kind: "declare",
                                          local: parameter.local,
                                          initializer,
                                      }
                                    : {
                                          kind: "declare",
                                          local: parameter.local,
                                      },
                            ];
                        },
                    ),
                    ...(last?.before ?? helper.body.statements),
                    ...(statement.kind === "declare"
                        ? [
                              {
                                  ...statement,
                                  initializer: returned ?? {
                                      node: call.node,
                                      type: checker.getUndefinedType(),
                                      kind: "constant" as const,
                                      value: undefined,
                                  },
                              },
                          ]
                        : returned
                          ? [{ kind: "expression" as const, value: returned }]
                          : []),
                ];
                // A parameter nothing reassigns holds its argument: its type.
                const argumentTypes = new Map(
                    helper.parameters.flatMap((parameter, index) =>
                        parameter.local.reassigned
                            ? []
                            : [
                                  [
                                      parameter.local,
                                      call.arguments[index]?.value.type ??
                                          parameter.local.type,
                                  ] as const,
                              ],
                    ),
                );
                const moved = movedStatements(
                    statements,
                    helper,
                    fn,
                    () => nextId++,
                    argumentTypes,
                    bound,
                );
                if (!moved) return undefined;
                fn.locals.push(...moved.locals);
                inlined.push({ call, from: helper });
                grew = true;
                // In the caller's own block: the call's declaration is the
                // caller's, read after it.
                return moved.statements;
            });
            rewriteFunction(fn, (expression) => {
                if (expression.kind !== "object") return undefined;
                let changed = false;
                const fields = expression.fields.map((field) => {
                    const call = unview(field);
                    const helper = helperOf(call, fn, engineObject);
                    const only = helper && returnedLast(helper);
                    if (
                        !helper ||
                        call.kind !== "call" ||
                        call.arguments.length !== helper.parameters.length ||
                        !only ||
                        only.before.length > 0 ||
                        !engineObject(helper.returnType) ||
                        !call.arguments.every(({ value }) => {
                            const read = unview(value);
                            return (
                                read.kind === "constant" ||
                                (read.kind === "local" &&
                                    !read.local.reassigned)
                            );
                        })
                    )
                        return field;
                    inlined.push({ call, from: helper });
                    changed = grew = true;
                    return returnedFor(helper, only.returned, call.arguments);
                });
                return changed ? { ...expression, fields } : undefined;
            });
        }
    }
    dropInlined(program, inlined);
    return inlined.length > 0;
}

/**
 * The array literal an awaited `Promise.all([...])` takes, no element
 * spread; undefined for another value.
 */
function awaitedPromiseAll(
    value: IrExpression,
): (IrExpression & { kind: "array" }) | undefined {
    const awaited = unview(value);
    const all = awaited.kind === "await" ? unview(awaited.value) : undefined;
    const list =
        all?.kind === "call" &&
        all.callee.kind === "intrinsic" &&
        all.callee.name === "Promise.all" &&
        all.callee.receiver === undefined &&
        all.arguments.length === 1 &&
        !all.arguments[0]!.spread
            ? unview(all.arguments[0]!.value)
            : undefined;
    return list?.kind === "array" &&
        !list.elements.some((element) => element.spread)
        ? list
        : undefined;
}

/** The passes `inlineHelpers` runs at most: helpers inlined into helpers. */
const MAX_INLINE_PASSES = 8;

/**
 * Whether a helper is one `inlineHelpers` inlines: a function of the
 * program (an async one where its call is awaited, `helperOf`), no
 * method, no rest parameter (a default one takes what `passesEach` says),
 * whose body is straight-line (only its last statement a `return`), holds
 * no function and reads no `this`, passing or returning what `carries`
 * answers for.
 */
function inlinedHelper(
    fn: IrFunction,
    carries: (type: ts.Type) => boolean,
): boolean {
    if (
        fn.generator ||
        fn.owner ||
        fn.parameters.some((parameter) => parameter.rest) ||
        holdsFunction(fn)
    )
        return false;
    // Straight-line: no return, or one, its last statement's.
    return (
        !readsThis(fn) &&
        (returnedLast(fn) !== undefined ||
            !fn.body.statements.some(containsReturn)) &&
        [
            fn.returnType,
            ...fn.parameters.map((parameter) => parameter.local.type),
        ].some(carries)
    );
}

/**
 * Whether a helper loads a texture whose argument generation prepares
 * (`prepared`, the texture's URL) a program function computes from one of
 * its parameters (`labelTextureUrl(text)`, a canvas helper's data URL):
 * each call's is that function's value for its own arguments, which
 * generation folds (`foldBrowserGeneratedStrings`) once the call is
 * inlined; a URL the helper spells itself (a template of a parameter) is
 * the call-site split's.
 */
function preparesFromParameters(fn: IrFunction): boolean {
    const parameters = new Set(
        fn.parameters.map((parameter) => parameter.local),
    );
    let prepares = false;
    walkFunction(fn, (expression) => {
        const name = engineCallName(expression);
        const operation =
            name === undefined ? undefined : engineOperation(name);
        if (operation?.result !== "texture" || expression.kind !== "call")
            return;
        for (const [index, parameter] of operation.parameters.entries()) {
            const argument = expression.arguments[index];
            if (parameter.kind !== "prepared" || !argument) continue;
            walker((call) => {
                if (call.kind !== "call" || call.callee.kind !== "function")
                    return;
                for (const passed of call.arguments)
                    walker((each) => {
                        if (each.kind === "local" && parameters.has(each.local))
                            prepares = true;
                    }).expression(passed.value);
            }).expression(argument.value);
        }
    });
    return prepares;
}

/**
 * Whether a helper copies one of its parameters onto an object
 * (`Object.assign(node, props)`, an element builder's properties): each
 * call's are then its own argument's, an object literal whose stores
 * emission spells one by one (`engineObjectAssign`), once the call is
 * inlined.
 */
function assignsParameter(fn: IrFunction): boolean {
    const parameters = new Set(fn.parameters.map(({ local }) => local));
    let assigns = false;
    walkFunction(fn, (expression) => {
        if (
            expression.kind !== "call" ||
            expression.callee.kind !== "intrinsic" ||
            expression.callee.name !== "Object.assign"
        )
            return;
        const source = expression.arguments[1];
        const read =
            source && !source.spread ? unview(source.value) : undefined;
        if (read?.kind === "local" && parameters.has(read.local))
            assigns = true;
    });
    return assigns;
}

/** Whether `fn` passes one of its own parameters directly to `createShaderMaterial`. */
function forwardsShaderOptions(fn: IrFunction): boolean {
    const parameters = new Set(fn.parameters.map(({ local }) => local));
    let forwards = false;
    walkFunction(fn, (expression) => {
        if (
            forwards ||
            expression.kind !== "call" ||
            engineCallName(expression) !== "createShaderMaterial"
        )
            return;
        const first = expression.arguments[0];
        if (!first || first.spread) return;
        const read = unview(first.value);
        if (read.kind === "local" && parameters.has(read.local))
            forwards = true;
    });
    return forwards;
}

/**
 * Each call `hoists` answers for inside a statement of `fn` (an argument,
 * an array element, an object field, the value returned) declared by a
 * fresh local just before the statement, which reads the local instead, as
 * long as nothing the statement evaluates before the call runs code: the
 * calls keep their run order. What the statement evaluates before such a call,
 * which may write what it reads, is declared before it too. Whether a call was.
 */
export function hoistCalls(
    fn: IrFunction,
    hoists: (call: IrExpression) => boolean,
    nextId: () => number,
    reads: AccessorReads,
    rebuilt: (from: IrExpression, to: IrExpression) => void = () => {},
): boolean {
    let any = false;
    rewriteBlocks(fn.body, (statement) => {
        const value =
            statement.kind === "expression" || statement.kind === "return"
                ? statement.value
                : statement.kind === "declare"
                  ? statement.initializer
                  : undefined;
        // A statement that is the call itself is inlined where it is.
        if (!value || (statement.kind !== "return" && hoists(unview(value))))
            return undefined;
        const first = declaredFirst(value, hoists, reads);
        if (first.length === 0) return undefined;
        any = true;
        const declared: IrStatement[] = [];
        const rewritten = rewriteInRunOrder(value, hoists, reads, {
            part(from, to) {
                if (from !== first[declared.length]) return to;
                const local: IrLocal = {
                    id: nextId(),
                    name: "element",
                    type: from.type,
                    declaration: from.node,
                    function: fn,
                    captured: false,
                    reassigned: false,
                };
                fn.locals.push(local);
                declared.push({ kind: "declare", local, initializer: to });
                return {
                    node: from.node,
                    type: from.type,
                    kind: "local",
                    local,
                };
            },
            rebuilt,
        });
        return [
            ...declared,
            statement.kind === "declare"
                ? { ...statement, initializer: rewritten }
                : { ...statement, value: rewritten },
        ];
    });
    return any;
}

/**
 * What `hoistCalls` declares of `value`, in run order: its calls, and each
 * part evaluated before the last of them that evaluated later could give
 * another value.
 */
function declaredFirst(
    value: IrExpression,
    hoists: (call: IrExpression) => boolean,
    reads: AccessorReads,
): readonly IrExpression[] {
    const parts: IrExpression[] = [];
    let calls = 0;
    rewriteInRunOrder(value, hoists, reads, {
        part(part) {
            if (hoists(unview(part))) calls = parts.push(part);
            else if (
                !["this", "class", "global"].includes(part.kind) &&
                !givesTheSameAnytime(part)
            ) {
                // The read of a member stands for those of what holds it.
                while (parts.length > calls && holds(part, parts.at(-1)!))
                    parts.pop();
                parts.push(part);
            }
            return part;
        },
        rebuilt() {},
    });
    return parts.slice(0, calls);
}

/** Whether a member's read is made of `inner`, an object it is read from. */
function holds(read: IrExpression, inner: IrExpression): boolean {
    const object =
        read.kind === "property" || read.kind === "element"
            ? read.object
            : read.kind === "view"
              ? read.value
              : undefined;
    return object !== undefined && (object === inner || holds(object, inner));
}

/**
 * Rewrites, in run order, each part a statement evaluates of `value`
 * before it runs code: a call `hoists` answers for, and a read. A call's
 * callee and arguments, an array's elements, an object's fields and the
 * object of a member are parts of their own; what one of them became makes
 * its holder anew (`rebuilt`).
 */
function rewriteInRunOrder(
    value: IrExpression,
    hoists: (call: IrExpression) => boolean,
    reads: AccessorReads,
    each: {
        readonly part: (from: IrExpression, to: IrExpression) => IrExpression;
        readonly rebuilt: (from: IrExpression, to: IrExpression) => void;
    },
): IrExpression {
    // Once a part runs code, a later call moved before the statement would
    // run before it.
    let ordered = true;
    const around = <T extends IrExpression>(
        from: T,
        changed: Partial<T>,
    ): T => {
        const entries = Object.entries(changed) as [keyof T, unknown][];
        if (entries.every(([key, field]) => from[key] === field)) return from;
        const to = { ...from, ...changed };
        each.rebuilt(from, to);
        return to;
    };
    const list = <T extends IrArgument>(items: readonly T[]): readonly T[] => {
        const visited = items.map((item) => {
            const to = visit(item.value);
            // It is iterated before what follows it is evaluated.
            if (item.spread) ordered = false;
            return to === item.value ? item : { ...item, value: to };
        });
        return visited.some((item, index) => item !== items[index])
            ? visited
            : items;
    };
    const visitCallee = (callee: IrCallee): IrCallee => {
        const read = calleeOperand(callee);
        if (!read) return callee;
        if (
            hasEffects(read, reads) ||
            (callee.kind === "keyed-method" && hasEffects(callee.key, reads))
        ) {
            ordered = false;
            return callee;
        }
        const to = visit(read);
        return to === read
            ? callee
            : callee.kind === "value"
              ? { ...callee, value: to }
              : ({ ...callee, receiver: to } as IrCallee);
    };
    const visit = (from: IrExpression): IrExpression => {
        if (!ordered) return from;
        if (hoists(unview(from))) return each.part(from, from);
        switch (from.kind) {
            case "call": {
                const callee = visitCallee(from.callee);
                const args = list(from.arguments);
                // The call runs after its arguments, before what follows.
                ordered = false;
                return around(from, { callee, arguments: args });
            }
            case "array":
                return around(from, { elements: list(from.elements) });
            case "object": {
                const fields = from.fields.map(visit);
                return fields.some(
                    (field, index) => field !== from.fields[index],
                )
                    ? around(from, { fields })
                    : from;
            }
            case "view":
                return around(from, { value: visit(from.value) });
            case "property":
            case "element": {
                if (from.kind === "element" && hasEffects(from.index, reads))
                    break;
                const to = around(from, { object: visit(from.object) });
                // An accessor the read runs is run after the object's call.
                if (hasOwnEffect(from, reads)) ordered = false;
                return ordered ? each.part(from, to) : to;
            }
        }
        if (hasEffects(from, reads)) {
            ordered = false;
            return from;
        }
        return each.part(from, from);
    };
    return visit(value);
}
/**
 * Whether a type is a record (no engine object itself, no array) with a
 * property holding an engine object, or a dictionary of them
 * (`Record<string, Texture2D>`).
 */
function holdsEngineRecord(type: ts.Type, checker: ts.TypeChecker): boolean {
    const record = checker.getNonNullableType(type);
    const entry = record.getStringIndexType();
    return (
        engineHandleKind(record) === undefined &&
        (record.flags & ts.TypeFlags.Object) !== 0 &&
        !checker.isArrayType(record) &&
        (record
            .getProperties()
            .some(
                (property) =>
                    engineHandleKind(
                        checker.getNonNullableType(
                            checker.getTypeOfSymbol(property),
                        ),
                    ) !== undefined,
            ) ||
            (entry !== undefined &&
                engineHandleKind(checker.getNonNullableType(entry)) !==
                    undefined))
    );
}

/**
 * A function's one returned value for a call's arguments (each a constant
 * or a local nothing reassigns, read again at each use): each parameter
 * read as its argument, each call in it the call site's own (`copiedCall`).
 */
function returnedFor(
    fn: IrFunction,
    returned: IrExpression,
    args: readonly IrArgument[],
): IrExpression {
    const passed = new Map(
        fn.parameters.map((parameter, index) => [
            parameter.local,
            args[index]!.value,
        ]),
    );
    const copy = rewriter((each) =>
        each.kind === "local" && passed.has(each.local)
            ? passed.get(each.local)
            : each.kind === "call"
              ? copiedCall(each, copy.expression)
              : undefined,
    );
    return copy.expression(returned);
}

/**
 * Each call of a parameter nothing reassigns that every call site passes
 * the same function literal (`passedArguments`), one capturing no local
 * and returning one value, every argument a constant or a local nothing
 * reassigns: that value for the call's arguments (`returnedFor`); a call
 * site then passes
 * the parameter nothing (`dropUnreadArguments`). Generation folds what it
 * folds of the value (a module-relative asset URL,
 * `foldModuleRelativeAssets`). Whether one was.
 */
function inlinePassedCallbacks(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const readBefore = localReads(program);
    let inlined = false;
    for (const fn of program.functions)
        rewriteFunction(fn, (call) => {
            const callee =
                call.kind === "call" && call.callee.kind === "value"
                    ? unview(call.callee.value)
                    : undefined;
            if (
                call.kind !== "call" ||
                callee?.kind !== "local" ||
                callee.local.reassigned
            )
                return undefined;
            const passed = (passedArguments(callee.local) ?? []).map(unview);
            const [first] = passed;
            const callback =
                first?.kind === "closure" ? first.function : undefined;
            const only = callback && returnedLast(callback);
            if (
                !callback ||
                !only ||
                only.before.length > 0 ||
                !passed.every(
                    (each) =>
                        each.kind === "closure" && each.function === callback,
                ) ||
                callback.async ||
                callback.generator ||
                callback.captures.length > 0 ||
                holdsFunction(callback) ||
                callback.parameters.some(
                    (parameter) =>
                        parameter.rest ||
                        parameter.initializer ||
                        parameter.local.reassigned,
                ) ||
                call.arguments.length !== callback.parameters.length ||
                !call.arguments.every(({ spread, value }) => {
                    const read = unview(value);
                    return (
                        !spread &&
                        (read.kind === "constant" ||
                            (read.kind === "local" && !read.local.reassigned))
                    );
                })
            )
                return undefined;
            inlined = true;
            return returnedFor(callback, only.returned, call.arguments);
        });
    // A callback every call of whose parameter was inlined is passed no
    // more: a function literal's evaluation runs no code.
    if (inlined)
        dropUnreadArguments(
            program,
            checker,
            readBefore,
            (argument) => unview(argument).kind === "closure",
        );
    return inlined;
}

/**
 * A call copied where it runs again (an unrolled element's, an inlined
 * call's): a new expression, its callee's operands and its arguments
 * through `inner`, so each copy is a creation of its own.
 */
function copiedCall(
    call: IrExpression & { kind: "call" },
    inner: (value: IrExpression) => IrExpression,
): IrExpression {
    const callee = call.callee;
    return {
        ...call,
        callee:
            callee.kind === "value"
                ? { ...callee, value: inner(callee.value) }
                : callee.kind === "keyed-method"
                  ? {
                        ...callee,
                        receiver: inner(callee.receiver),
                        key: inner(callee.key),
                    }
                  : "receiver" in callee && callee.receiver
                    ? { ...callee, receiver: inner(callee.receiver) }
                    : callee,
        arguments: call.arguments.map((argument) => ({
            ...argument,
            value: inner(argument.value),
        })),
    };
}

/**
 * Statements of `from`'s body moved into `into` (`ownedStatements`):
 * each local `from` declares there a fresh one of `into`'s, which the
 * caller adds to its locals once the move is kept. Undefined where a
 * statement is not kept.
 */
function movedStatements(
    statements: readonly IrStatement[],
    from: IrFunction,
    into: IrFunction,
    nextId: () => number,
    types: ReadonlyMap<IrLocal, ts.Type> = new Map(),
    /** Locals of `from` that are one of `into`'s already (an inlined parameter's argument). */
    bound: ReadonlyMap<IrLocal, IrLocal> = new Map(),
): { statements: IrStatement[]; locals: IrLocal[] } | undefined {
    const locals: IrLocal[] = [];
    const moved = ownedStatements(statements, from, (local) => {
        const held = bound.get(local);
        if (held) return held;
        const own = {
            ...local,
            id: nextId(),
            function: into,
            captured: false,
            type: types.get(local) ?? local.type,
        };
        locals.push(own);
        return own;
    });
    return moved && { statements: moved, locals };
}

/**
 * After calls were inlined or unrolled (their callee's body moved into
 * the caller): the functions only those calls reached go, and what only
 * a moved function captured is its caller's own local again.
 */
function dropInlined(
    program: IrProgram,
    inlined: readonly { call: IrExpression; from: IrFunction }[],
): void {
    dropUnreachedFunctions(
        program,
        inlined.map(({ call }) => call),
    );
    for (const { from } of inlined)
        for (const local of from.captures)
            local.captured = program.functions.some(
                (fn) => fn !== local.function && fn.captures.includes(local),
            );
}

/** Whether a function's body holds a function of its own (a closure, an accessor). */
function holdsFunction(fn: IrFunction): boolean {
    let holds = false;
    walkFunction(fn, (expression) => {
        if (
            expression.kind === "closure" ||
            expression.kind === "object-members"
        )
            holds = true;
    });
    return holds;
}

/** Whether a function, or one it reaches (`reachedFunctions`), calls an engine operation. */
function reachesEngineOperation(fn: IrFunction): boolean {
    return [...reachedFunctions([fn])].some((each) => {
        let calls = false;
        walkFunction(each, (expression) => {
            if (engineCallName(expression) !== undefined) calls = true;
        });
        return calls;
    });
}

/**
 * Statements of `from`'s body (`foldIteration`'s) moved into another
 * function: each local `from` declares there the one `own` makes for it,
 * at its declaration and at each read and store. Undefined for a statement
 * `foldIteration` does not keep.
 */
function ownedStatements(
    statements: readonly IrStatement[],
    from: IrFunction,
    own: (local: IrLocal) => IrLocal,
): IrStatement[] | undefined {
    const owned = new Map<IrLocal, IrLocal>();
    const local = (each: IrLocal): IrLocal => {
        if (each.function !== from) return each;
        const known = owned.get(each);
        if (known) return known;
        const made = own(each);
        owned.set(each, made);
        return made;
    };
    const rewrite = rewriter((each) => {
        if (each.kind === "local" && each.local.function === from)
            return { ...each, local: local(each.local) };
        if (
            (each.kind === "assign" || each.kind === "update") &&
            each.target.kind === "local" &&
            each.target.local.function === from
        ) {
            const target = {
                kind: "local" as const,
                local: local(each.target.local),
            };
            return each.kind === "assign"
                ? { ...each, target, value: rewrite.expression(each.value) }
                : { ...each, target };
        }
        // Each moved call is the mover's own creation (`copiedCall`).
        return each.kind === "call"
            ? copiedCall(each, rewrite.expression)
            : undefined;
    });
    const block = (body: IrBlock): IrBlock | undefined => {
        const inner = list(body.statements);
        return inner && { statements: inner };
    };
    // The moved loops a statement is in.
    let loops = 0;
    const statement = (each: IrStatement): IrStatement | undefined => {
        switch (each.kind) {
            case "expression":
            case "throw":
                return { ...each, value: rewrite.expression(each.value) };
            case "declare":
                return {
                    ...each,
                    local: local(each.local),
                    ...(each.initializer && {
                        initializer: rewrite.expression(each.initializer),
                    }),
                };
            case "block": {
                const body = block(each.body);
                return body && { kind: "block", body };
            }
            // A loop moves whole: its breaks and continues its own.
            case "for-of": {
                if (each.label) return undefined;
                loops++;
                const body = block(each.body);
                loops--;
                return body
                    ? {
                          ...each,
                          local: local(each.local),
                          iterable: rewrite.expression(each.iterable),
                          body,
                      }
                    : undefined;
            }
            case "break":
            case "continue":
                return loops > 0 && !each.label ? each : undefined;
            case "if": {
                const then = block(each.then);
                const otherwise = each.otherwise && block(each.otherwise);
                if (!then || (each.otherwise && !otherwise)) return undefined;
                return {
                    ...each,
                    test: rewrite.expression(each.test),
                    then,
                    ...(otherwise && { otherwise }),
                };
            }
            case "try": {
                const body = block(each.body);
                const handler = each.handler && block(each.handler);
                const finalizer = each.finalizer && block(each.finalizer);
                if (
                    !body ||
                    (each.handler && !handler) ||
                    (each.finalizer && !finalizer)
                )
                    return undefined;
                return {
                    ...each,
                    body,
                    ...(each.catchLocal && {
                        catchLocal: local(each.catchLocal),
                    }),
                    ...(handler && { handler }),
                    ...(finalizer && { finalizer }),
                };
            }
            default:
                return undefined;
        }
    };
    const list = (each: readonly IrStatement[]): IrStatement[] | undefined => {
        const kept: IrStatement[] = [];
        for (const one of each) {
            const moved = statement(one);
            if (!moved) return undefined;
            kept.push(moved);
        }
        return kept;
    };
    return list(statements);
}

/** Data generation knows as JSON, crossing into a run (`ExecutedArgument`); undefined for anything else. */
export function jsonArgument(
    value: GenerationValue,
): { readonly argument: ExecutedArgument } | undefined {
    if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
    )
        return { argument: value };
    if (isGenerationList(value)) {
        const elements: ExecutedArgument[] = [];
        for (const element of value) {
            const crossed = jsonArgument(element);
            if (!crossed) return undefined;
            elements.push(crossed.argument);
        }
        return { argument: elements };
    }
    if (typeof value !== "object") return undefined;
    const record: Record<string, ExecutedArgument> = {};
    for (const [key, member] of Object.entries(value)) {
        if (member === undefined) continue;
        const crossed = jsonArgument(member);
        if (!crossed) return undefined;
        record[key] = crossed.argument;
    }
    return { argument: record };
}

/**
 * A pass over decoded documents: the input-name alias restorer
 * over a document (`restoreInputNameAliases`), or a function a module
 * other than the entry's declares, called with a document and data
 * generation knows, run at generation (`executeApplicationFunction`)
 * without writing through its
 * arguments: what it returns. Undefined for any other call.
 */
function documentPass(
    checker: ts.TypeChecker,
    entryFile: ts.SourceFile,
    expression: IrExpression,
): GenerationValue | undefined {
    if (
        expression.kind !== "call" ||
        expression.callee.kind !== "function" ||
        expression.arguments.some((each) => each.spread)
    )
        return undefined;
    const declaration = expression.callee.function.declaration;
    if (
        !ts.isFunctionDeclaration(declaration) ||
        declaration.getSourceFile() === entryFile
    )
        return undefined;
    const values = expression.arguments.map((each) =>
        generationValue(each.value),
    );
    if (
        !values.some(
            (value) =>
                typeof value === "object" &&
                value !== null &&
                documentObjects.has(value),
        )
    )
        return undefined;
    if (isInputNameAliasRestorer(checker, declaration)) {
        const [document] = expression.arguments;
        // The restorer writes the document it restores: only one no
        // other read holds.
        return document &&
            expression.arguments.length === 1 &&
            isDecodedDocument(unview(document.value))
            ? jsonDocument(restoreInputNameAliases(values[0]), expression.node)
            : undefined;
    }
    const args: (ExecutedArgument | undefined)[] = [];
    for (const value of values) {
        if (value === UNKNOWN_AT_GENERATION) return undefined;
        if (value === undefined) {
            args.push(undefined);
            continue;
        }
        const crossed = jsonArgument(value);
        if (!crossed) return undefined;
        args.push(crossed.argument);
    }
    return jsonDocument(
        executeApplicationFunction(
            { ...closedRunContext(checker), readOnlyArguments: true },
            declaration,
            args,
            declaration.name?.text ?? "A document pass",
        ),
        expression.node,
    );
}

/** The document a promise of a compressed JSON document settles with (`foldCompressedJson`). */
function settledDocument(
    checker: ts.TypeChecker,
    expression: IrExpression,
    visiting = new Set<IrFunction>(),
): GenerationValue | undefined {
    const call = unview(expression);
    if (call.kind !== "call" || call.arguments.some((each) => each.spread))
        return undefined;
    if (
        call.callee.kind === "intrinsic" &&
        call.callee.name === "Promise.prototype.then" &&
        call.callee.receiver &&
        call.arguments.length === 1
    ) {
        const restorer = callbackFunction(call.arguments[0]!.value);
        const settled =
            restorer &&
            ts.isFunctionDeclaration(restorer.declaration) &&
            isInputNameAliasRestorer(checker, restorer.declaration)
                ? settledDocument(checker, call.callee.receiver, visiting)
                : undefined;
        return settled === undefined
            ? undefined
            : jsonDocument(restoreInputNameAliases(settled), call.node);
    }
    if (call.callee.kind !== "function") return undefined;
    const fn = call.callee.function;
    if (
        ts.isFunctionDeclaration(fn.declaration) &&
        isGzipBase64JsonDecoder(checker, fn.declaration)
    ) {
        const [encoded] = call.arguments;
        const text =
            encoded && call.arguments.length === 1
                ? generationValue(encoded.value)
                : undefined;
        if (typeof text !== "string")
            return refuse(
                call.node,
                "A gzip/base64 JSON decoder's argument is one string generation knows.",
            );
        let decoded: unknown;
        try {
            decoded = decodedGzipBase64Json(text);
        } catch (error) {
            return refuse(
                call.node,
                `Unable to decode the static gzip/base64 JSON: ${String(error)}`,
            );
        }
        return jsonDocument(decoded, call.node);
    }
    const [only] = fn.body.statements;
    if (
        call.arguments.length !== 0 ||
        fn.parameters.length !== 0 ||
        fn.generator ||
        fn.owner ||
        visiting.has(fn)
    )
        return undefined;
    if (
        !fn.async &&
        fn.body.statements.length === 1 &&
        only?.kind === "return" &&
        only.value
    ) {
        visiting.add(fn);
        try {
            return settledDocument(checker, only.value, visiting);
        } finally {
            visiting.delete(fn);
        }
    }
    return builtDocument(fn);
}

/**
 * What a function returns, where its body declares locals generation knows
 * and returns data generation knows that holds a decoded document
 * (`documentObjects`), as `getGraph`'s `{ json, textures }`: its run
 * reads nothing else and writes nothing. Undefined otherwise.
 */
function builtDocument(fn: IrFunction): GenerationValue | undefined {
    const shape = returnedLast(fn);
    if (
        !shape ||
        shape.before.some(
            (each) =>
                each.kind !== "declare" ||
                each.local.reassigned ||
                !each.initializer ||
                generationValue(each.initializer) === UNKNOWN_AT_GENERATION,
        )
    )
        return undefined;
    const returned = shape.returned;
    const value = generationValue(returned);
    if (typeof value !== "object" || value === null) return undefined;
    const holdsDocument = (held: GenerationValue): boolean =>
        typeof held === "object" &&
        held !== null &&
        (documentObjects.has(held) || Object.values(held).some(holdsDocument));
    return holdsDocument(value) ? value : undefined;
}

/**
 * A function body that runs its statements and ends returning a value, no
 * other statement returning: the statements before, and the value.
 */
export function returnedLast(
    fn: IrFunction,
): { before: readonly IrStatement[]; returned: IrExpression } | undefined {
    const statements = fn.body.statements;
    const last = statements.at(-1);
    if (last?.kind !== "return" || !last.value) return undefined;
    const before = statements.slice(0, -1);
    return before.some(containsReturn)
        ? undefined
        : { before, returned: last.value };
}

/** A `JSON.parse` result, as the generation value it is. */
function jsonDocument(json: unknown, site: ts.Node): GenerationValue {
    if (json === null || isGenerationScalar(json)) return json;
    if (Array.isArray(json))
        return json.map((each: unknown) => jsonDocument(each, site));
    if (typeof json === "object")
        return Object.fromEntries(
            Object.entries(json).map(([key, each]) => [
                key,
                jsonDocument(each, site),
            ]),
        );
    return refuse(site, "A JSON document holds a value JSON cannot represent.");
}

/**
 * Whether a `loadGltf` argument is a packaged fetch's bytes folded to the
 * fetch's URL (`foldPackagedFetches`): raw data the pin parses with no
 * base URL.
 */
export function isFetchedGltfData(expression: IrExpression): boolean {
    return fetchedGltfData.has(expression);
}

/**
 * A fetch of a URL generation knows, with at most a cache mode, whose
 * response the program reads only through `ok` and one `arrayBuffer()`
 * that `loadGltf` parses: a generation-time response. `ok` folds to true, the bytes to the URL
 * (`isFetchedGltfData`), and the fetch and its response go; the engine
 * reach packages the file, refusing one it cannot read or that needs a
 * base URL. Any other fetch stays, which emission refuses.
 */
function foldPackagedFetches(
    program: IrProgram,
    compileOptions?: ResolvedCompileOptions,
): void {
    const reads = unwrittenCalls(program);
    const isReadablePackaged = (url: string): boolean => {
        if (!compileOptions) return false;
        const logical = packagedModuleUrl(url);
        const source = resolveBundledAsset(
            logical,
            compileOptions.fileName,
            compileOptions,
        );
        return (
            localAssetPath(source, resolve(compileOptions.fileName)) !==
                undefined &&
            readablePackagedAsset({ options: compileOptions }, source)
        );
    };
    const isFoldableFetchCall = (
        call: IrExpression,
    ): IrExpression | undefined => {
        if (
            call.kind !== "call" ||
            call.callee.kind !== "intrinsic" ||
            call.callee.name !== "fetch" ||
            call.arguments.length < 1 ||
            call.arguments.length > 2 ||
            call.arguments.some((argument) => argument.spread)
        )
            return undefined;
        const [url, options] = call.arguments;
        if (
            typeof generationValue(url!.value) !== "string" ||
            hasEffects(url!.value, reads)
        )
            return undefined;
        if (options) {
            const object = unview(options.value);
            const mode = objectField(options.value, "cache");
            const known = mode && generationValue(mode);
            if (
                object.kind !== "object" ||
                object.layout.fields.length !== 1 ||
                typeof known !== "string" ||
                !CACHE_MODES.has(known)
            )
                return undefined;
        }
        return url!.value;
    };
    const packagedBufferCall = (
        node: ts.Node,
        type: ts.Type,
        url: IrExpression,
    ): IrExpression => ({
        node,
        type,
        kind: "call",
        callee: {
            kind: "intrinsic",
            name: READ_PACKAGED_ARRAY_BUFFER,
            optional: false,
        },
        arguments: [
            {
                spread: false,
                value: {
                    node: url.node,
                    type: url.type,
                    kind: "constant",
                    value: generationValue(url) as string,
                },
            },
        ],
        optional: false,
    });
    // Direct form: `await (await fetch(url)).arrayBuffer()` where `url` is a
    // readable local packaged asset.
    if (compileOptions) {
        for (const fn of program.functions)
            rewriteFunction(fn, (expression) => {
                if (expression.kind !== "await") return undefined;
                const inner = unview(expression.value);
                if (
                    inner.kind !== "call" ||
                    inner.callee.kind !== "intrinsic" ||
                    inner.callee.name !== "Body.prototype.arrayBuffer" ||
                    !inner.callee.receiver ||
                    inner.arguments.length !== 0
                )
                    return undefined;
                const receiver = unview(inner.callee.receiver);
                const fetched =
                    receiver.kind === "await"
                        ? unview(receiver.value)
                        : receiver;
                const url = isFoldableFetchCall(fetched);
                if (!url) return undefined;
                const urlText = generationValue(url);
                if (typeof urlText !== "string" || !isReadablePackaged(urlText))
                    return undefined;
                return packagedBufferCall(
                    expression.node,
                    expression.type,
                    url,
                );
            });
    }
    const declared: [IrLocal, IrExpression][] = [];
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind === "declare" && statement.initializer)
                declared.push([statement.local, statement.initializer]);
            return undefined;
        });
    const urls = new Map<IrLocal, IrExpression>();
    for (const [local, initializer] of declared) {
        if (local.reassigned) continue;
        const url = isFoldableFetchCall(awaitedValue(initializer));
        if (!url) continue;
        urls.set(local, url);
    }
    if (urls.size === 0) return;
    // Each response's reads: every one an `ok`, `status` (for readable packaged
    // files), or the one `await res.arrayBuffer()` (passed to `loadGltf`, or
    // read directly when the file is packaged on disk).
    const uses = new Map<IrLocal, number>();
    const allowed = new Map<
        IrLocal,
        { ok: number; status: number; gltfBytes: number; directBytes: number }
    >();
    const responseOf = (value: IrExpression): IrLocal | undefined => {
        const read = unview(value);
        return read.kind === "local" && urls.has(read.local)
            ? read.local
            : undefined;
    };
    const parsedBody = (argument: IrExpression): IrLocal | undefined => {
        const call = awaitedValue(argument);
        return call.kind === "call" &&
            call.callee.kind === "intrinsic" &&
            call.callee.name === "Body.prototype.arrayBuffer" &&
            call.callee.receiver &&
            call.arguments.length === 0
            ? responseOf(call.callee.receiver)
            : undefined;
    };
    const count = (
        local: IrLocal,
        use: "ok" | "status" | "gltfBytes" | "directBytes",
    ): void => {
        const each = allowed.get(local) ?? {
            ok: 0,
            status: 0,
            gltfBytes: 0,
            directBytes: 0,
        };
        each[use]++;
        allowed.set(local, each);
    };
    const gltfBodyExprs = new Set<IrExpression>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                engineCallName(expression) === "loadGltf" &&
                expression.kind === "call" &&
                expression.arguments[1]
            ) {
                const bytes = parsedBody(expression.arguments[1].value);
                if (bytes) {
                    gltfBodyExprs.add(unview(expression.arguments[1].value));
                    count(bytes, "gltfBytes");
                }
            }
        });
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "local" && urls.has(expression.local))
                uses.set(
                    expression.local,
                    (uses.get(expression.local) ?? 0) + 1,
                );
            if (expression.kind === "property") {
                const target = responseOf(expression.object);
                if (target && expression.name === "ok") count(target, "ok");
                else if (target && expression.name === "status")
                    count(target, "status");
            }
            if (expression.kind === "await" && !gltfBodyExprs.has(expression)) {
                const target = parsedBody(expression);
                if (target) count(target, "directBytes");
            }
        });
    const foldedGltf = new Set<IrLocal>();
    const foldedDirect = new Set<IrLocal>();
    for (const [local, url] of urls) {
        const each = allowed.get(local);
        if (!each) continue;
        if (
            each.gltfBytes === 1 &&
            each.directBytes === 0 &&
            each.status === 0 &&
            each.ok + each.gltfBytes === uses.get(local)
        ) {
            foldedGltf.add(local);
        } else if (
            each.directBytes === 1 &&
            each.gltfBytes === 0 &&
            each.ok + each.status + each.directBytes === uses.get(local)
        ) {
            const urlText = generationValue(url);
            if (typeof urlText === "string" && isReadablePackaged(urlText))
                foldedDirect.add(local);
        }
    }
    const folded = new Set([...foldedGltf, ...foldedDirect]);
    if (folded.size === 0) return;
    for (const fn of program.functions) {
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind === "property" &&
                expression.name === "ok" &&
                folded.has(responseOf(expression.object)!)
            )
                return {
                    node: expression.node,
                    type: expression.type,
                    kind: "constant",
                    value: true,
                };
            if (
                expression.kind === "property" &&
                expression.name === "status" &&
                foldedDirect.has(responseOf(expression.object)!)
            )
                return {
                    node: expression.node,
                    type: expression.type,
                    kind: "constant",
                    value: 200,
                };
            if (expression.kind === "await") {
                const response = parsedBody(expression);
                if (response && foldedDirect.has(response))
                    return packagedBufferCall(
                        expression.node,
                        expression.type,
                        urls.get(response)!,
                    );
            }
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "loadGltf"
            )
                return undefined;
            const bytes = expression.arguments[1];
            const response = bytes && parsedBody(bytes.value);
            if (!bytes || !response || !foldedGltf.has(response))
                return undefined;
            const url = urls.get(response)!;
            const data: IrExpression = {
                node: bytes.value.node,
                type: url.type,
                kind: "constant",
                value: generationValue(url) as string,
            };
            fetchedGltfData.add(data);
            return {
                ...expression,
                arguments: expression.arguments.map((each) =>
                    each === bytes ? { ...each, value: data } : each,
                ),
            };
        });
        rewriteBlocks(fn.body, (statement) =>
            statement.kind === "declare" && folded.has(statement.local)
                ? null
                : undefined,
        );
        const kept = fn.captures.filter((local) => !folded.has(local));
        fn.captures.splice(0, fn.captures.length, ...kept);
    }
}

/**
 * Whether a value is the module's own URL: `import.meta.url`, or a local
 * never reassigned declared with it.
 */
function isModuleUrl(expression: IrExpression): boolean {
    const read = unview(expression);
    if (read.kind === "local") {
        // A parameter every call site passes a module URL (`passedArguments`).
        const passed = passedArguments(read.local);
        if (passed) return passed.every(isModuleUrl);
        const initializer = localInitializer(read.local);
        return initializer !== undefined && isModuleUrl(initializer);
    }
    return (
        read.kind === "constant" &&
        ts.isExpression(read.node) &&
        isImportMetaUrlSyntax(unwrapExpression(read.node))
    );
}

/**
 * Reads a pinned constant's member (`PhysicsShapeType.SPHERE`) as the
 * constant it is (`pinnedConstantProperty`): the pin declares no object holding it.
 */
function foldPinnedConstants(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            const constantName =
                expression.kind === "property"
                    ? engineConstantName(expression.object)
                    : undefined;
            if (
                expression.kind !== "property" ||
                constantName === undefined ||
                !ts.isPropertyAccessExpression(expression.node)
            )
                return undefined;
            const value =
                pinnedConstantProperty(checker, expression.node) ??
                (toneMappingExportNames().includes(constantName) &&
                (expression.name === "id" ||
                    expression.name === "helpersWGSL" ||
                    expression.name === "callWGSL")
                    ? pinnedToneMapping(constantName, sharedPinnedContext())[
                          expression.name
                      ]
                    : undefined);
            return value === undefined
                ? undefined
                : {
                      node: expression.node,
                      type: expression.type,
                      kind: "constant",
                      value,
                  };
        });
}

type PinnedHandleMemberPhase = "statement" | "expression";

type PinnedCallExpression = Extract<IrExpression, { kind: "call" }>;

/**
 * One declarative rule for pinned-handle member accesses, handle-member calls,
 * and engine-operation / helper folds that lower to pinned engine operations
 * (or rewritten intrinsics / constants):
 *
 * - `"member-call"`: `owner.<property>.<method|intrinsic>(...args)` (or
 *   optional chain `owner.<property>?.<method>(...args)`). Covers light pushes,
 *   sprite hooks, physics character-controller observables, physics private
 *   member calls, texture disposal, and `form.elements.namedItem`.
 * - `"member-read"`: property chain `owner.<path...>[.<member>]` lowering to a
 *   pinned operation (`body._world`, `body._hkBody`, `world._bodies.length`) or
 *   constant (`world._hknp.ActivationState.<member>`).
 * - `"call-fold"`: call-level folds to pinned operations or intrinsics
 *   (`getContainerMeshes({ entities })`, `setSpriteRendererTarget(..., null)`,
 *   `dispatchEvent(new CustomEvent(...))`).
 *
 * Omitted `phase` defaults to `"expression"`; omitted `optional` defaults to `"none"`.
 */
type PinnedHandleMemberRule =
    | {
          readonly kind: "member-call";
          readonly phase?: "statement" | "expression";
          readonly property: string;
          readonly method?: string;
          readonly intrinsic?: string;
          readonly matchesOwner: (
              owner: IrExpression,
              checker: ts.TypeChecker,
          ) => boolean;
          readonly optional?:
              "none" | "allow-property" | "any" | "optional-method" | "refuse";
          readonly receiverKind?: "property" | "view";
          readonly arity?: number;
          readonly passArguments?: false;
          readonly operation?:
              | string
              | ((method: string, argCount: number) => string | undefined);
          readonly rewriteReceiver?: true;
          readonly refuseOptional?: string;
          readonly refuseArity?: string;
          readonly refuseNonStatement?: string;
      }
    | {
          readonly kind: "member-read";
          readonly phase?: "expression";
          readonly path: readonly string[];
          readonly members?: readonly string[];
          readonly constantMembers?: Readonly<Record<string, number>>;
          readonly matchesOwner: (
              owner: IrExpression,
              checker: ts.TypeChecker,
          ) => boolean;
          readonly operation?: string | ((member: string) => string);
      }
    | {
          readonly kind: "call-fold";
          readonly phase?: "expression";
          readonly operation?: string;
          readonly arity?: number;
          readonly match: (
              call: PinnedCallExpression,
              checker: ts.TypeChecker,
          ) => IrExpression | undefined;
      };

const isPhysicsWorld = (owner: IrExpression): boolean =>
    engineHandleKind(unview(owner).type) === "physics-world";

// A Window-only entry reaches the same custom dispatch as a scene, without running
// the pinned engine member rewrites.
const CUSTOM_EVENT_DISPATCH: PinnedCallFoldRule = {
    kind: "call-fold",
    arity: 1,
    match: (call) => {
        const target =
            call.callee.kind === "intrinsic"
                ? DISPATCH_CUSTOM_EVENTS.get(call.callee.name)
                : undefined;
        const constructed = target
            ? unview(call.arguments[0]!.value)
            : undefined;
        return target &&
            constructed?.kind === "new-intrinsic" &&
            constructed.name === "CustomEvent"
            ? {
                  ...call,
                  callee: {
                      kind: "intrinsic",
                      name: target.name,
                      optional: false,
                  },
                  arguments: constructed.arguments,
              }
            : undefined;
    },
};

/**
 * The clone the pin's container of one entity holds,
 * `{ entities: [cloneTransformNode(node)] }` (a clone a run-time choice
 * places as a container): the native runtime holds it as the clone's asset
 * container (`bbl::cloned_asset_container`). Undefined for another expression.
 */
export function containerLiteralEntity(
    expression: IrExpression,
): IrExpression | undefined {
    const literal = unview(expression);
    if (
        literal.kind !== "object" ||
        literal.layout.fields.length !== 1 ||
        literal.layout.fields[0]!.name !== "entities"
    )
        return undefined;
    const list = literal.fields[0] && unview(literal.fields[0]);
    const [entity] = list?.kind === "array" ? list.elements : [];
    return list?.kind === "array" &&
        list.elements.length === 1 &&
        entity &&
        !entity.spread &&
        engineCallName(unview(entity.value)) === "cloneTransformNode"
        ? entity.value
        : undefined;
}

/**
 * Whether an expression is a container the program makes as an object of its
 * own: an object literal, or an instance of a class of its own, whose
 * `entities` are the engine's scene nodes and lights, or none (`[]`).
 */
export function isOwnContainer(expression: IrExpression): boolean {
    const made = unview(expression);
    const layout =
        made.kind === "object" || made.kind === "object-members"
            ? made.layout
            : made.kind === "new"
              ? made.class.layout
              : undefined;
    const entities =
        layout?.fields.find(({ name }) => name === "entities")?.type ??
        (made.kind === "new"
            ? made.class.accessors.get("entities")?.get?.returnType
            : undefined);
    const elements = entities?.getNumberIndexType();
    return (
        elements !== undefined &&
        unionMembers(elements).every((member) => {
            const kind = engineHandleKind(member);
            return (
                (member.flags & ts.TypeFlags.Never) !== 0 ||
                kind === "light" ||
                isSceneNodeHandle(kind)
            );
        })
    );
}

const ownContainersOf = new WeakMap<IrProgram, readonly IrExpression[]>();

/** Every container the program makes (`isOwnContainer`). */
export function ownContainers(program: IrProgram): readonly IrExpression[] {
    const known = ownContainersOf.get(program);
    if (known) return known;
    const found: IrExpression[] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (isOwnContainer(value)) found.push(value);
        });
    ownContainersOf.set(program, found);
    return found;
}

/**
 * The `entities` of a container the program makes itself, by its type or by
 * the literal a local holds: the field's own value where the container is a
 * literal of nothing else, else a read of it. Undefined for a loaded asset
 * and for the one-clone literal the native runtime holds as one.
 */
function programEntities(
    container: IrExpression,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    if (containerLiteralEntity(container)) return undefined;
    const held = heldValue(container);
    // A local typed as the pin's container reads as the literal it holds.
    const { type } = held.kind === "object" ? held : container;
    const field = checker.getPropertyOfType(type, "entities");
    if (!field || engineHandleKind(type) === "asset") return undefined;
    const literal = unview(container);
    return literal.kind === "object" && literal.layout.fields.length === 1
        ? literal.fields[0]
        : {
              node: container.node,
              type: checker.getTypeOfSymbol(field),
              kind: "property",
              object: { ...container, type },
              name: "entities",
              optional: false,
          };
}

const PINNED_HANDLE_MEMBER_RULES: readonly PinnedHandleMemberRule[] = [
    // ---- statement phase (before argument hoisting) -------------------------
    // `scene.lights.push(light)` -> `addToScene(scene, light)`
    {
        kind: "member-call",
        phase: "statement",
        property: "lights",
        method: "push",
        intrinsic: "Array.prototype.push",
        matchesOwner: (owner, checker) =>
            pinnedHandleKind(checker.getNonNullableType(owner.type)) ===
            "scene",
        optional: "refuse",
        arity: 1,
        operation: "addToScene",
        refuseOptional: "an optional push to a scene's lights",
        refuseArity: "a push to a scene's lights of other than one light",
        refuseNonStatement: "a push to a scene's lights whose length is read",
    },
    // `renderer._beforeUpdate.push(hook)` -> `spriteRendererBeforeUpdate(renderer, hook)`
    {
        kind: "member-call",
        phase: "statement",
        property: "_beforeUpdate",
        method: "push",
        intrinsic: "Array.prototype.push",
        matchesOwner: (owner) =>
            pinnedResourceValueKind(owner.type) === "sprite-renderer",
        optional: "allow-property",
        arity: 1,
        operation: "spriteRendererBeforeUpdate",
    },
    // `controller.onTriggerCollisionObservable.add(handler)` -> `characterControllerTriggerCollision`
    {
        kind: "member-call",
        phase: "statement",
        property: "onTriggerCollisionObservable",
        method: "add",
        matchesOwner: (owner, checker) =>
            engineHandleKind(checker.getNonNullableType(owner.type)) ===
            "physics-character-controller",
        arity: 1,
        operation: "characterControllerTriggerCollision",
    },

    // ---- expression phase (after event handler store folding) ---------------
    // Private Lite physics records: `body._world`, `body._hkBody`,
    // `world._bodies.{length,includes}`, `world._hknp.{ActivationState,<op>}`,
    // `world._thin?.count`, `world._thin!.instance`.
    {
        kind: "member-read",
        path: [],
        members: ["_world", "_hkBody"],
        matchesOwner: (owner) =>
            engineHandleKind(unview(owner).type) === "physics-body",
        operation: (member) => `PhysicsBody.${member}`,
    },
    {
        kind: "member-read",
        path: ["_bodies", "length"],
        matchesOwner: isPhysicsWorld,
        operation: "PhysicsWorld._bodies.length",
    },
    {
        kind: "member-read",
        path: ["_hknp", "ActivationState"],
        constantMembers: PHYSICS_PRIVATE.activationStates,
        matchesOwner: isPhysicsWorld,
    },
    {
        kind: "member-call",
        property: "_bodies",
        method: "includes",
        intrinsic: "Array.prototype.includes",
        matchesOwner: isPhysicsWorld,
        arity: 1,
        operation: "PhysicsWorld._bodies.includes",
    },
    {
        kind: "member-call",
        property: "_thin",
        method: "count",
        matchesOwner: isPhysicsWorld,
        optional: "optional-method",
        receiverKind: "property",
        arity: 1,
        operation: "PhysicsWorld._thin?.count",
    },
    {
        kind: "member-call",
        property: "_thin",
        method: "instance",
        matchesOwner: isPhysicsWorld,
        receiverKind: "view",
        arity: 2,
        operation: "PhysicsWorld._thin!.instance",
    },
    {
        kind: "member-call",
        property: "_hknp",
        matchesOwner: isPhysicsWorld,
        operation: (method, argCount) => {
            const name = `PhysicsWorld._hknp.${method}`;
            return engineOperation(name)?.required === argCount + 1
                ? name
                : undefined;
        },
    },
    // `texture.texture.destroy()` -> `destroyTexture2D(texture)`
    {
        kind: "member-call",
        property: "texture",
        method: "destroy",
        intrinsic: "GPUTexture.prototype.destroy",
        matchesOwner: (owner) =>
            engineHandleKind(unview(owner).type) === "texture",
        optional: "any",
        passArguments: false,
        operation: "destroyTexture2D",
    },
    // `form.elements.namedItem(name)` -> `form.<FORM_NAMED_ITEM>(name)`
    {
        kind: "member-call",
        property: "elements",
        intrinsic: FORM_NAMED_ITEM,
        matchesOwner: (owner) =>
            libraryName(owner.type.getNonNullableType()) === "HTMLFormElement",
        optional: "any",
        rewriteReceiver: true,
    },
    // `getContainerMeshes(container)` of an object the program makes, no loaded
    // asset: the walk of its `entities` (a one-clone literal is the clone's
    // asset, `containerLiteralEntity`)
    {
        kind: "call-fold",
        operation: "getContainerMeshes",
        arity: 1,
        match: (call, checker) => {
            const container = call.arguments[0]!.value;
            const entities = programEntities(container, checker);
            return entities
                ? {
                      ...call,
                      callee: pinnedOperationCallee(
                          "getContainerMeshes({ entities })",
                      ),
                      arguments: [{ value: entities, spread: false }],
                  }
                : undefined;
        },
    },
    // `setSpriteRendererTarget(renderer, null)` -> `clearSpriteRendererTarget(renderer)`
    {
        kind: "call-fold",
        operation: "setSpriteRendererTarget",
        arity: 2,
        match: (call) =>
            generationValue(call.arguments[1]!.value) === null
                ? pinnedOperationCall(
                      call.node,
                      call.type,
                      "clearSpriteRendererTarget",
                      [call.arguments[0]!.value],
                  )
                : undefined,
    },
    CUSTOM_EVENT_DISPATCH,
];

function matchMemberReadRule(
    expression: IrExpression,
    rule: Extract<PinnedHandleMemberRule, { kind: "member-read" }>,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    if (expression.kind !== "property") return undefined;
    let current: IrExpression = expression;
    let leafName: string | undefined;
    if (rule.constantMembers) {
        if (!Object.hasOwn(rule.constantMembers, expression.name))
            return undefined;
        leafName = expression.name;
        current = unview(expression.object);
    } else if (rule.members) {
        if (!rule.members.includes(expression.name)) return undefined;
        leafName = expression.name;
        current =
            rule.path.length > 0
                ? unview(expression.object)
                : expression.object;
    }
    for (let index = rule.path.length - 1; index >= 0; index--) {
        if (current.kind !== "property" || current.name !== rule.path[index])
            return undefined;
        current = index > 0 ? unview(current.object) : current.object;
    }
    if (!rule.matchesOwner(current, checker)) return undefined;
    if (rule.constantMembers && leafName !== undefined)
        return {
            node: expression.node,
            type: expression.type,
            kind: "constant",
            value: rule.constantMembers[leafName],
        };
    const operation =
        typeof rule.operation === "function"
            ? rule.operation(leafName ?? expression.name)
            : rule.operation;
    return operation
        ? pinnedOperationCall(expression.node, expression.type, operation, [
              current,
          ])
        : undefined;
}

function matchMemberCallRule(
    expression: IrExpression,
    rule: Extract<PinnedHandleMemberRule, { kind: "member-call" }>,
    checker: ts.TypeChecker,
    inStatementPosition: boolean,
): IrExpression | undefined {
    const chain =
        expression.kind === "optional-chain"
            ? unview(expression.value)
            : undefined;
    const call = chain ?? expression;
    if (call.kind !== "call") return undefined;
    const callee = call.callee;
    let rawReceiver: IrExpression;
    let calleeOptional: boolean;
    let matchedMethod: string | undefined;
    if (callee.kind === "method") {
        if (
            rule.method !== undefined
                ? callee.name !== rule.method
                : typeof rule.operation !== "function"
        )
            return undefined;
        rawReceiver = callee.receiver;
        calleeOptional = callee.optional;
        matchedMethod = callee.name;
    } else if (
        callee.kind === "intrinsic" &&
        callee.receiver &&
        rule.intrinsic !== undefined &&
        callee.name === rule.intrinsic
    ) {
        rawReceiver = callee.receiver;
        calleeOptional = callee.optional;
    } else {
        return undefined;
    }
    if (rule.receiverKind && rawReceiver.kind !== rule.receiverKind)
        return undefined;
    const receiverChain =
        rawReceiver.kind === "optional-chain"
            ? unview(rawReceiver.value)
            : undefined;
    const member = receiverChain ?? unview(rawReceiver);
    if (
        member.kind !== "property" ||
        member.name !== rule.property ||
        !rule.matchesOwner(member.object, checker)
    )
        return undefined;
    const anyOptional = Boolean(
        chain ||
        receiverChain ||
        member.optional ||
        calleeOptional ||
        call.optional,
    );
    switch (rule.optional ?? "none") {
        case "refuse":
            if (anyOptional)
                refuse(
                    call.node,
                    rule.refuseOptional ??
                        `an optional call to ${rule.property}.${matchedMethod ?? rule.intrinsic ?? ""}`,
                );
            break;
        case "none":
            if (anyOptional) return undefined;
            break;
        case "allow-property":
            if (chain || receiverChain || calleeOptional || call.optional)
                return undefined;
            break;
        case "any":
            if (chain || receiverChain) return undefined;
            break;
        case "optional-method":
            if (!chain || !calleeOptional) return undefined;
            break;
    }
    if (rule.arity !== undefined) {
        if (
            call.arguments.length !== rule.arity ||
            call.arguments.some((argument) => argument.spread)
        ) {
            if (rule.refuseArity) refuse(call.node, rule.refuseArity);
            return undefined;
        }
    } else if (
        typeof rule.operation === "function" &&
        call.arguments.some((argument) => argument.spread)
    ) {
        return undefined;
    }
    if (!inStatementPosition && rule.refuseNonStatement)
        refuse(call.node, rule.refuseNonStatement);
    if (rule.rewriteReceiver)
        return callee.kind === "intrinsic"
            ? { ...call, callee: { ...callee, receiver: member.object } }
            : undefined;
    const operation =
        typeof rule.operation === "function"
            ? matchedMethod !== undefined
                ? rule.operation(matchedMethod, call.arguments.length)
                : undefined
            : rule.operation;
    if (!operation) return undefined;
    const args =
        rule.passArguments === false
            ? [member.object]
            : [
                  member.object,
                  ...call.arguments.map((argument) => argument.value),
              ];
    return pinnedOperationCall(
        expression.node,
        inStatementPosition ? checker.getVoidType() : expression.type,
        operation,
        args,
    );
}

type PinnedMemberCallRule = Extract<
    PinnedHandleMemberRule,
    { kind: "member-call" }
>;
type PinnedMemberReadRule = Extract<
    PinnedHandleMemberRule,
    { kind: "member-read" }
>;
type PinnedCallFoldRule = Extract<
    PinnedHandleMemberRule,
    { kind: "call-fold" }
>;

interface PinnedRuleIndex {
    readonly empty: boolean;
    readonly memberReadByName: ReadonlyMap<
        string,
        readonly PinnedMemberReadRule[]
    >;
    readonly memberCallByProperty: ReadonlyMap<
        string,
        readonly PinnedMemberCallRule[]
    >;
    readonly callFoldByOperation: ReadonlyMap<
        string,
        readonly PinnedCallFoldRule[]
    >;
    readonly callFoldGeneric: readonly PinnedCallFoldRule[];
}

function buildPinnedRuleIndex(
    rules: readonly PinnedHandleMemberRule[],
): PinnedRuleIndex {
    const memberReadByName = new Map<string, PinnedMemberReadRule[]>();
    const memberCallByProperty = new Map<string, PinnedMemberCallRule[]>();
    const callFoldByOperation = new Map<string, PinnedCallFoldRule[]>();
    const callFoldGeneric: PinnedCallFoldRule[] = [];
    const push = <V>(map: Map<string, V[]>, key: string, value: V): void => {
        const list = map.get(key);
        if (list) list.push(value);
        else map.set(key, [value]);
    };
    for (const rule of rules) {
        if (rule.kind === "member-read") {
            const names = rule.constantMembers
                ? Object.keys(rule.constantMembers)
                : (rule.members ??
                  (rule.path.length > 0
                      ? [rule.path[rule.path.length - 1]!]
                      : []));
            for (const name of names) push(memberReadByName, name, rule);
        } else if (rule.kind === "member-call") {
            push(memberCallByProperty, rule.property, rule);
        } else if (rule.operation !== undefined) {
            push(callFoldByOperation, rule.operation, rule);
        } else {
            callFoldGeneric.push(rule);
        }
    }
    return {
        empty: rules.length === 0,
        memberReadByName,
        memberCallByProperty,
        callFoldByOperation,
        callFoldGeneric,
    };
}

const PINNED_RULE_INDEXES: Readonly<
    Record<PinnedHandleMemberPhase, PinnedRuleIndex>
> = {
    statement: buildPinnedRuleIndex(
        PINNED_HANDLE_MEMBER_RULES.filter((rule) => rule.phase === "statement"),
    ),
    expression: buildPinnedRuleIndex(
        PINNED_HANDLE_MEMBER_RULES.filter(
            (rule) => (rule.phase ?? "expression") === "expression",
        ),
    ),
};

const STATEMENT_NON_STATEMENT_RULE_INDEX = buildPinnedRuleIndex(
    PINNED_HANDLE_MEMBER_RULES.filter(
        (rule): rule is PinnedMemberCallRule =>
            rule.phase === "statement" &&
            rule.kind === "member-call" &&
            rule.refuseNonStatement !== undefined,
    ),
);

function matchCallFoldRule(
    candidate: PinnedCallExpression,
    rule: PinnedCallFoldRule,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    if (
        (rule.operation === undefined ||
            engineCallName(candidate) === rule.operation) &&
        (rule.arity === undefined ||
            (candidate.arguments.length === rule.arity &&
                !candidate.arguments.some((arg) => arg.spread)))
    )
        return rule.match(candidate, checker);
    return undefined;
}

function memberCallPropertyName(expression: IrExpression): string | undefined {
    const call =
        expression.kind === "optional-chain"
            ? unview(expression.value)
            : expression;
    if (call.kind !== "call") return undefined;
    const callee = call.callee;
    const rawReceiver =
        callee.kind === "method"
            ? callee.receiver
            : callee.kind === "intrinsic" && callee.receiver
              ? callee.receiver
              : undefined;
    if (!rawReceiver) return undefined;
    const member =
        rawReceiver.kind === "optional-chain"
            ? unview(rawReceiver.value)
            : unview(rawReceiver);
    return member.kind === "property" ? member.name : undefined;
}

function matchPinnedHandleMemberRule(
    expression: IrExpression,
    index: PinnedRuleIndex,
    checker: ts.TypeChecker,
    inStatementPosition: boolean,
): IrExpression | undefined {
    switch (expression.kind) {
        case "property": {
            const rules = index.memberReadByName.get(expression.name);
            if (!rules) return undefined;
            for (const rule of rules) {
                const matched = matchMemberReadRule(expression, rule, checker);
                if (matched) return matched;
            }
            return undefined;
        }
        case "optional-chain": {
            if (index.memberCallByProperty.size === 0) return undefined;
            const property = memberCallPropertyName(expression);
            const rules = property
                ? index.memberCallByProperty.get(property)
                : undefined;
            if (!rules) return undefined;
            for (const rule of rules) {
                const matched = matchMemberCallRule(
                    expression,
                    rule,
                    checker,
                    inStatementPosition,
                );
                if (matched) return matched;
            }
            return undefined;
        }
        case "call": {
            if (index.memberCallByProperty.size > 0) {
                const property = memberCallPropertyName(expression);
                const rules = property
                    ? index.memberCallByProperty.get(property)
                    : undefined;
                if (rules)
                    for (const rule of rules) {
                        const matched = matchMemberCallRule(
                            expression,
                            rule,
                            checker,
                            inStatementPosition,
                        );
                        if (matched) return matched;
                    }
            }
            if (index.callFoldByOperation.size > 0) {
                const operation = engineCallName(expression);
                const rules =
                    operation !== undefined
                        ? index.callFoldByOperation.get(operation)
                        : undefined;
                if (rules)
                    for (const rule of rules) {
                        const matched = matchCallFoldRule(
                            expression,
                            rule,
                            checker,
                        );
                        if (matched) return matched;
                    }
            }
            for (const rule of index.callFoldGeneric) {
                const matched = matchCallFoldRule(expression, rule, checker);
                if (matched) return matched;
            }
            return undefined;
        }
        default:
            return undefined;
    }
}

/**
 * Applies the unified pinned-handle member rule table for the requested phase:
 * `"statement"` (statement-only member calls before argument hoisting, with
 * explicit refusals for unread-result rules used in expression position), or
 * `"expression"` (physics private members, container folds, and handle-member
 * expression folds after event handler store folding).
 */
function applyPinnedHandleMemberRules(
    program: IrProgram,
    checker: ts.TypeChecker,
    phase: PinnedHandleMemberPhase,
): void {
    const index = PINNED_RULE_INDEXES[phase];
    if (index.empty) return;
    if (phase === "statement") {
        for (const fn of program.functions) {
            rewriteBlocks(fn.body, (statement) => {
                if (statement.kind !== "expression") return undefined;
                const folded = matchPinnedHandleMemberRule(
                    unview(statement.value),
                    index,
                    checker,
                    true,
                );
                return folded
                    ? { kind: "expression", value: folded }
                    : undefined;
            });
            if (!STATEMENT_NON_STATEMENT_RULE_INDEX.empty)
                walkFunction(fn, (expression) => {
                    matchPinnedHandleMemberRule(
                        expression,
                        STATEMENT_NON_STATEMENT_RULE_INDEX,
                        checker,
                        false,
                    );
                });
        }
        return;
    }
    const rewrite = rewriter((expression) => {
        const folded = matchPinnedHandleMemberRule(
            expression,
            index,
            checker,
            false,
        );
        return folded ? rewrite.expression(folded) : undefined;
    });
    for (const fn of program.functions) {
        fn.parameters.forEach((parameter, index) => {
            const initializer =
                parameter.initializer &&
                rewrite.expression(parameter.initializer);
            if (initializer !== parameter.initializer)
                fn.parameters[index] = {
                    ...parameter,
                    ...(initializer && { initializer }),
                };
        });
        rewrite.block(fn.body);
    }
}

/**
 * Reads the page's `location` as the values generation knows (the
 * deployment's, `deploymentLocation`).
 */
function foldLocation(
    program: IrProgram,
    location: (property: LocationProperty) => string | undefined,
): void {
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "global" ||
                !expression.name.startsWith("location.")
            )
                return undefined;
            const property = locationProperty(
                expression.name.slice("location.".length),
            );
            const value = property && location(property);
            return value === undefined
                ? undefined
                : {
                      node: expression.node,
                      type: expression.type,
                      kind: "constant",
                      value,
                  };
        });
}

/**
 * The page's inline module script (`IrProgram.loader`) settled: the branches generation
 * decides pruned, its entry import must then run unconditionally, last;
 * its marker goes, the entry's own evaluation following the script.
 */
function settleLoader(
    program: IrProgram,
    loader: NonNullable<IrProgram["loader"]>,
): void {
    const reads = unwrittenCalls(program);
    const dropped: (IrExpression | IrBlock)[] = [];
    pruneSettledIfs(loader.body, (test) => settledTest(test, reads), dropped);
    dropUnreachedFunctions(program, dropped);
    const marker = (statement: IrStatement): boolean =>
        statement.kind === "expression" &&
        statement.value.node === loader.entryImport;
    // Blocks run their statements in order: the script's top level, flat.
    const flat = (statements: readonly IrStatement[]): IrStatement[] =>
        statements.flatMap((statement) =>
            statement.kind === "block"
                ? flat(statement.body.statements)
                : [statement],
        );
    const script = flat(loader.body.statements);
    const last = script.at(-1);
    if (last && marker(last)) {
        loader.body.statements.splice(
            0,
            loader.body.statements.length,
            ...script.slice(0, -1),
        );
        return;
    }
    let nested = false;
    rewriteBlocks(loader.body, (statement) => {
        if (marker(statement)) nested = true;
        return undefined;
    });
    refuse(
        loader.entryImport,
        nested ? PAGE_ENTRY_IMPORT_UNDECIDED : PAGE_ENTRY_IMPORT_UNREACHED,
    );
}

/**
 * Declares the value a read of a query object built from a known text
 * has at generation, where the reads'
 * receivers and arguments run no code; then erases the query objects
 * nothing reads any more: building one runs no code.
 */
function foldQueries(program: IrProgram): void {
    const accessors = unwrittenCalls(program);
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "declare" || !statement.initializer)
                return undefined;
            const reads = queryReads(statement.initializer);
            if (
                reads.length === 0 ||
                !reads.every((read) => operandsRunNoCode(read, accessors))
            )
                return undefined;
            const value = generationValue(statement.initializer);
            return value === UNKNOWN_AT_GENERATION ||
                (typeof value === "object" && value !== null)
                ? undefined
                : {
                      ...statement,
                      initializer: {
                          node: statement.initializer.node,
                          type: statement.initializer.type,
                          kind: "constant",
                          value,
                      },
                  };
        });
    const reads = localReads(program);
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) =>
            statement.kind === "declare" &&
            statement.initializer &&
            !reads.has(statement.local) &&
            generationQuery(statement.initializer) !== undefined
                ? null
                : undefined,
        );
}

/**
 * Whether a test is true where generation settles it and evaluating it runs
 * no code (`reads`: a property read may run a getter's); undefined where the
 * run settles it.
 */
export function settledTest(
    test: IrExpression,
    reads: AccessorReads,
    known?: KnownTruthiness,
): boolean | undefined {
    if (hasEffects(test, reads, (object) => pathMember(object) !== undefined))
        return undefined;
    return settledTruthiness(test, new Set(), known);
}

/** What a caller knows of a local's truthiness that generation does not (the engine reach's made objects). */
export type KnownTruthiness = (local: IrLocal) => boolean | undefined;

/**
 * Whether a value is truthy where generation settles that, though not
 * always the value itself: an engine object an operation made, an object,
 * array or function literal whatever its members, a local `known` answers
 * for, a never-reassigned local through its initializer, and `!`, `&&`,
 * `||`, `??` and a conditional over
 * such operands.
 */
function settledTruthiness(
    expression: IrExpression,
    seen: ReadonlySet<IrLocal> = new Set(),
    known?: KnownTruthiness,
): boolean | undefined {
    const settle = (
        each: IrExpression,
        within: ReadonlySet<IrLocal> = seen,
    ): boolean | undefined => settledTruthiness(each, within, known);
    const value = generationValue(expression);
    if (value !== UNKNOWN_AT_GENERATION) return generationTruthy(value);
    if (madeEngineObject(expression)) return true;
    const read = unview(expression);
    switch (read.kind) {
        case "object":
        case "object-members":
        case "array":
        case "closure":
            return true;
        case "local": {
            const held = pathHeld(read.local);
            if (
                held &&
                "value" in held &&
                typeof held.value === "object" &&
                held.value !== null &&
                partialRecordValues.has(held.value)
            )
                return true;
            const answered = known?.(read.local);
            if (answered !== undefined) return answered;
            const initializer = localInitializer(read.local);
            if (read.local.reassigned || seen.has(read.local) || !initializer)
                return undefined;
            return settle(initializer, new Set([...seen, read.local]));
        }
        case "property": {
            const onPath = pathMember(unview(read.object));
            if (onPath) {
                const member = recordMember(onPath.value, read.name);
                if (
                    typeof member === "object" &&
                    member !== null &&
                    partialRecordValues.has(member)
                )
                    return true;
            }
            return undefined;
        }
        case "unary": {
            const operand =
                read.operator === "!" ? settle(read.operand) : undefined;
            return operand === undefined ? undefined : !operand;
        }
        case "conditional": {
            const test = settle(read.test);
            return test === undefined
                ? undefined
                : settle(test ? read.then : read.otherwise);
        }
        // A program function's result where its body declares and evaluates,
        // then returns one value: that value's.
        case "call": {
            const fn = programCallee(read);
            const shape = fn && !fn.async && !fn.generator && returnedLast(fn);
            return shape &&
                shape.before.every(
                    (each) =>
                        each.kind === "declare" || each.kind === "expression",
                )
                ? settle(shape.returned)
                : undefined;
        }
        case "logical": {
            if (read.operator === "??") return undefined;
            const left = settle(read.left);
            if (left === undefined) return undefined;
            return left === (read.operator === "||")
                ? left
                : settle(read.right);
        }
        default:
            return undefined;
    }
}

/**
 * Whether a value is null or undefined where generation settles it (a
 * `??`'s left, `settledTest`'s conditions); undefined where the run does.
 */
export function settledNullish(
    value: IrExpression,
    reads: AccessorReads,
): boolean | undefined {
    if (hasEffects(value, reads)) return undefined;
    const known = generationValue(value);
    return known !== UNKNOWN_AT_GENERATION
        ? known === null || known === undefined
        : madeEngineObject(value)
          ? false
          : undefined;
}

/**
 * Whether a value is an engine object an engine operation made: its call,
 * through views and awaits and the locals never reassigned declared with
 * it, typed one engine object kind (`engineHandleKind`) that is never null
 * or undefined. Such a value is truthy wherever it is read.
 */
function madeEngineObject(
    expression: IrExpression,
    seen = new Set<IrLocal>(),
): boolean {
    const read = unview(expression);
    if (read.kind === "await") return madeEngineObject(read.value, seen);
    if (read.kind === "local") {
        if (read.local.reassigned || seen.has(read.local)) return false;
        seen.add(read.local);
        const initializer = localInitializer(read.local);
        return initializer !== undefined && madeEngineObject(initializer, seen);
    }
    return (
        engineCallName(read) !== undefined &&
        !read.type.isUnion() &&
        engineHandleKind(read.type) !== undefined
    );
}

/**
 * An object literal whose spreads are object literals (`{ a, ...{ b } }`,
 * a conditional spread `pruneSettledBranches` settled): the plain object
 * literal of its members in source order, where each key is set once and
 * the keys are its layout's, in their order. Nothing reads the spread
 * object itself, and its fields evaluate where they did.
 */
function flattenLiteralSpreads(program: IrProgram): void {
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (expression.kind !== "object-members") return undefined;
            const names: string[] = [];
            const values: IrExpression[] = [];
            for (const member of expression.members) {
                if (member.kind === "field") {
                    const field = expression.layout.fields[member.field];
                    if (!field) return undefined;
                    names.push(field.name);
                    values.push(member.value);
                    continue;
                }
                const spread =
                    member.kind === "spread" ? unview(member.value) : undefined;
                if (spread?.kind !== "object") return undefined;
                spread.layout.fields.forEach((field, index) => {
                    const value = spread.fields[index];
                    if (value) {
                        names.push(field.name);
                        values.push(value);
                    }
                });
            }
            // The plain literal evaluates its fields in its layout's order:
            // two members that order swaps evaluate as in source order where
            // one of them is inert.
            const layout = expression.layout.fields.map((field) =>
                names.indexOf(field.name),
            );
            if (
                names.length !== layout.length ||
                new Set(names).size !== names.length ||
                layout.some((at) => at < 0) ||
                layout.some((at, index) =>
                    layout
                        .slice(index + 1)
                        .some(
                            (later) =>
                                later < at &&
                                !inert(values[at]!) &&
                                !inert(values[later]!),
                        ),
                )
            )
                return undefined;
            return {
                kind: "object",
                node: expression.node,
                type: expression.type,
                layout: expression.layout,
                fields: layout.map((at) => values[at]!),
            };
        });
}

/** Whether a value is constants and literals of them alone: its evaluation reads and writes nothing. */
function inert(value: IrExpression): boolean {
    let inert = true;
    walker((each) => {
        if (!["constant", "view", "array", "object"].includes(each.kind))
            inert = false;
    }).expression(value);
    return inert;
}

/**
 * Keeps only the branch an `if` or a conditional expression takes where
 * generation settles its condition and evaluating it runs no code: the
 * other branch is
 * unreachable, and its machinery (an import, an engine operation) is not
 * reached. A pruned conditional is its branch viewed at its type. A test
 * of the page's canvas holds (`pageCanvasRead`).
 */
function pruneSettledBranches(program: IrProgram): void {
    const reads = unwrittenCalls(program);
    const settled = (test: IrExpression): boolean | undefined =>
        settledTest(test, reads) ?? (pageCanvasRead(test) || undefined);
    // The branches not taken, whose functions go once nothing else reaches them.
    const dropped: (IrExpression | IrBlock)[] = [];
    for (const fn of program.functions) {
        pruneSettledIfs(fn.body, settled, dropped);
        // A pruned branch may hold another settled conditional: until none.
        for (let pruned = true; pruned;) {
            pruned = false;
            rewriteFunction(fn, (expression) => {
                const taken =
                    expression.kind === "conditional"
                        ? settled(expression.test)
                        : undefined;
                if (expression.kind !== "conditional" || taken === undefined)
                    return undefined;
                pruned = true;
                dropped.push(taken ? expression.otherwise : expression.then);
                return {
                    node: expression.node,
                    type: expression.type,
                    kind: "view",
                    value: taken ? expression.then : expression.otherwise,
                };
            });
        }
    }
    dropUnreachedFunctions(program, dropped);
}

/**
 * Keeps only the branch each `if` in `block` takes where `settled`
 * decides its test; the branches not taken go to `dropped`.
 */
function pruneSettledIfs(
    block: IrBlock,
    settled: (test: IrExpression) => boolean | undefined,
    dropped: (IrExpression | IrBlock)[],
): void {
    rewriteBlocks(block, (statement) => {
        const taken =
            statement.kind === "if" ? settled(statement.test) : undefined;
        if (statement.kind !== "if" || taken === undefined) return undefined;
        const branch = taken ? statement.then : statement.otherwise;
        const other = taken ? statement.otherwise : statement.then;
        if (other) dropped.push(other);
        return branch ? { kind: "block", body: branch } : null;
    });
}

/**
 * The arguments the call sites pass a parameter, one per site, where every
 * site passes it through the parameter (`parameterArguments`); undefined
 * for another local. A caller checking a property of the argument (its
 * provenance) checks each.
 */
export function passedArguments(
    parameter: IrLocal,
): readonly IrExpression[] | undefined {
    return getParameterArguments(parameter);
}

/**
 * The argument every call site passes a parameter (`parameterArguments`),
 * where generation knows them all to have the same primitive value, or to
 * be the same part of a decoded document (`documentObjects`): the first
 * of them; undefined otherwise.
 */
let knownArgumentCache = new WeakMap<IrLocal, IrExpression | null>();

function knownArgument(parameter: IrLocal): IrExpression | undefined {
    const passed = passedArguments(parameter);
    if (!passed || passed.length === 0 || readingLocals.has(parameter))
        return undefined;
    const cacheable =
        readingLocals.size === 0 &&
        pathValues.size === 0 &&
        !formattedMath &&
        evaluatingFunctions.size === 0;
    if (cacheable) {
        const cached = knownArgumentCache.get(parameter);
        if (cached !== undefined) return cached ?? undefined;
    }
    readingLocals.add(parameter);
    let result: IrExpression | undefined;
    try {
        const first = generationValue(passed[0]!);
        if (
            first !== UNKNOWN_AT_GENERATION &&
            (typeof first !== "object" ||
                first === null ||
                documentObjects.has(first))
        ) {
            let same = true;
            for (let i = 1; i < passed.length; i++) {
                if (!Object.is(generationValue(passed[i]!), first)) {
                    same = false;
                    break;
                }
            }
            if (same) result = passed[0];
        }
    } finally {
        readingLocals.delete(parameter);
    }
    if (cacheable) knownArgumentCache.set(parameter, result ?? null);
    return result;
}

/**
 * Every value generation knows an expression holds wherever it runs: its
 * value, each value a parameter's call sites pass it
 * (`parameterArguments`), or each element of the read-only array literal
 * a loop local takes in turn (`literalElements`); undefined where one is
 * unknown.
 */
export function possibleValues(
    expression: IrExpression,
): readonly GenerationValue[] | undefined {
    const known = generationValue(expression);
    if (known !== UNKNOWN_AT_GENERATION) return [known];
    const read = unview(expression);
    if (read.kind === "conditional") {
        const thenValues = possibleValues(read.then);
        const elseValues = possibleValues(read.otherwise);
        return thenValues && elseValues
            ? [...thenValues, ...elseValues]
            : undefined;
    }
    if (read.kind !== "local" || readingLocals.has(read.local))
        return undefined;
    const iterable = read.local.reassigned
        ? undefined
        : loopIterables.get(read.local);
    const passed = iterable
        ? literalElements(iterable)
        : passedArguments(read.local);
    if (!passed || passed.length === 0) return undefined;
    readingLocals.add(read.local);
    try {
        const values = passed.map(possibleValues);
        return values.every((each) => each !== undefined)
            ? values.flat()
            : undefined;
    } finally {
        readingLocals.delete(read.local);
    }
}

/**
 * Every expression a value may be where it runs: the literal it is on the
 * walk's path (`literalOf`), else itself, or for a parameter each
 * argument its call sites pass it (`parameterArguments`, else
 * `engineHandedArguments`), followed as `possibleValues` follows them;
 * undefined for a parameter read within its own arguments.
 */
export function possibleExpressions(
    expression: IrExpression,
): readonly IrExpression[] | undefined {
    const literal = literalOf(expression);
    if (literal) return [literal];
    const read = unview(expression);
    const passed =
        read.kind === "local"
            ? (passedArguments(read.local) ??
              engineHandedArguments.get(read.local))
            : undefined;
    if (read.kind !== "local" || !passed || passed.length === 0)
        return [expression];
    if (readingLocals.has(read.local)) return undefined;
    readingLocals.add(read.local);
    try {
        const each = passed.map(possibleExpressions);
        return each.every((one) => one !== undefined) ? each.flat() : undefined;
    } finally {
        readingLocals.delete(read.local);
    }
}

/**
 * Every object literal an expression may be (`possibleExpressions`, each
 * one's `objectFields`); undefined where one is not a literal.
 */
export function possibleObjectFields(
    expression: IrExpression,
): readonly ReadonlyMap<string, IrExpression>[] | undefined {
    const literals = possibleExpressions(expression)?.map(objectFields);
    return literals?.every((each) => each !== undefined) ? literals : undefined;
}

/** An object literal's field `name`, through views; undefined when it has none. */
export function objectField(
    expression: IrExpression,
    name: string,
): IrExpression | undefined {
    return objectFields(expression)?.get(name);
}

/**
 * An object literal's field `name` that nothing after it replaces
 * (`{ ...defaults(), name: v }`): its last data member of that name, where
 * no spread, run-time key or accessor of that name follows; undefined
 * otherwise.
 */
export function finalObjectField(
    expression: IrExpression,
    name: string,
): IrExpression | undefined {
    const object = unview(expression);
    if (object.kind !== "object-members") return objectField(expression, name);
    let found: IrExpression | undefined;
    for (const member of object.members) {
        const named =
            (member.kind === "field" || member.kind === "accessor") &&
            object.layout.fields[member.field]!.name === name;
        if (member.kind === "field" && named) found = member.value;
        else if (named || member.kind === "spread" || member.kind === "keyed")
            found = undefined;
    }
    return found;
}

/**
 * An options literal with its conditional spreads resolved
 * (`...(test ? { a } : {})`): its fields, or its first such spread's test
 * and the literal with each arm's fields in the spread's place.
 */
export type OptionLiteral =
    | { readonly fields: ReadonlyMap<string, IrExpression> }
    | {
          readonly condition: IrExpression;
          readonly then: OptionLiteral;
          readonly otherwise: OptionLiteral;
      };

/**
 * An options literal of plain fields and spreads of a test between two
 * plain literals, or a test between two plain literals itself
 * (`c ? { a } : { b }`), as its arms (`OptionLiteral`); undefined for
 * another expression, and for a plain literal (`objectFields`).
 */
export function conditionalOptionLiteral(
    expression: IrExpression,
): OptionLiteral | undefined {
    const object = unview(expression);
    if (object.kind === "conditional") {
        const then = objectFields(object.then);
        const otherwise = objectFields(object.otherwise);
        return then && otherwise
            ? {
                  condition: object.test,
                  then: { fields: then },
                  otherwise: { fields: otherwise },
              }
            : undefined;
    }
    if (
        object.kind !== "object-members" ||
        !object.members.some((member) => member.kind === "spread")
    )
        return undefined;
    const literal = (
        members: readonly IrObjectMember[],
        fields: ReadonlyMap<string, IrExpression>,
    ): OptionLiteral | undefined => {
        const own = new Map(fields);
        for (const [index, member] of members.entries()) {
            if (member.kind === "field") {
                own.set(object.layout.fields[member.field]!.name, member.value);
                continue;
            }
            const spread =
                member.kind === "spread" ? unview(member.value) : undefined;
            if (spread?.kind !== "conditional") return undefined;
            const arm = (value: IrExpression) => {
                const armFields = objectFields(value);
                return (
                    armFields &&
                    literal(
                        members.slice(index + 1),
                        new Map([...own, ...armFields]),
                    )
                );
            };
            const then = arm(spread.then);
            const otherwise = arm(spread.otherwise);
            return then && otherwise
                ? { condition: spread.test, then, otherwise }
                : undefined;
        }
        return { fields: own };
    };
    return literal(object.members, new Map());
}

/**
 * A Texture2D facade object wrapping a `RenderTarget`'s color attachment
 * (`{ get view() { return rt._colorView!; }, sampler, _sampleType } as unknown as Texture2D`):
 * returns the underlying `RenderTarget` expression, or undefined for another expression.
 */
export function renderTargetColorWrap(
    expression: IrExpression,
    visible?: ReadonlySet<IrLocal>,
): IrExpression | undefined {
    const object = unview(expression);
    const allowed = new Set(["view", "texture", "sampler", "_sampleType"]);
    let viewExpr: IrExpression | undefined;
    if (object.kind === "object") {
        for (const [index, field] of object.layout.fields.entries()) {
            if (!allowed.has(field.name)) return undefined;
            if (field.name === "view") viewExpr = object.fields[index];
        }
    } else if (object.kind === "object-members") {
        for (const member of object.members) {
            if (member.kind === "field") {
                const name = object.layout.fields[member.field]?.name;
                if (!name || !allowed.has(name)) return undefined;
                if (name === "view") viewExpr = member.value;
            } else if (member.kind === "accessor") {
                const name = object.layout.fields[member.field]?.name;
                if (!name || !allowed.has(name) || member.set) return undefined;
                if (name === "view" && member.get) {
                    const [only, ...rest] = member.get.body.statements;
                    if (
                        rest.length === 0 &&
                        only?.kind === "return" &&
                        only.value
                    )
                        viewExpr = only.value;
                }
            } else {
                return undefined;
            }
        }
    } else {
        return undefined;
    }
    if (!viewExpr) return undefined;
    const prop = unview(viewExpr);
    if (prop.kind !== "property" || prop.name !== "_colorView")
        return undefined;
    const owner = unview(prop.object);
    if (pinnedHandleKind(owner.type) === "render-target") return owner;
    if (owner.kind === "local" && !owner.local.reassigned) {
        const init = localInitializer(owner.local);
        if (init) {
            const target = unview(init);
            if (pinnedHandleKind(target.type) === "render-target") {
                if (
                    !visible ||
                    target.kind !== "local" ||
                    visible.has(target.local)
                )
                    return target;
                return owner;
            }
        }
        // A helper parameter typed as a RenderTarget internals interface
        // exposing `_colorView` (e.g. `(ri: RenderTargetInternals) => ...`).
        if (owner.type.getProperty("_colorView") !== undefined) return owner;
    }
    return undefined;
}

/**
 * An object literal's fields by name: a plain literal's, or the data
 * members of a literal of data members alone (`object-members`, a case
 * split's resolved spreads), the last setting a name winning; undefined
 * for another value.
 */
export function objectFields(
    expression: IrExpression,
): ReadonlyMap<string, IrExpression> | undefined {
    const object = unview(expression);
    if (object.kind === "object")
        return new Map(
            object.layout.fields.map((field, index) => [
                field.name,
                object.fields[index]!,
            ]),
        );
    if (object.kind !== "object-members") return undefined;
    const fields = new Map<string, IrExpression>();
    for (const member of object.members) {
        if (member.kind === "field") {
            fields.set(object.layout.fields[member.field]!.name, member.value);
            continue;
        }
        if (member.kind !== "spread") return undefined;
        const spread = unview(member.value);
        let spreadFields: ReadonlyMap<string, IrExpression> | undefined;
        if (spread.kind === "conditional") {
            const test = generationValue(spread.test);
            if (test === UNKNOWN_AT_GENERATION) return undefined;
            spreadFields = objectFields(test ? spread.then : spread.otherwise);
        } else {
            spreadFields = objectFields(spread);
        }
        if (!spreadFields) return undefined;
        for (const [key, value] of spreadFields) fields.set(key, value);
    }
    return fields;
}

/** A literal's fields (`objectFields`), each one named in `names`: `refuseKey` refuses another, at its value. */
export function closedFields(
    fields: ReadonlyMap<string, IrExpression>,
    names: readonly string[],
    refuseKey: (key: string, value: IrExpression) => never,
): ReadonlyMap<string, IrExpression> {
    for (const [key, value] of fields)
        if (!names.includes(key)) refuseKey(key, value);
    return fields;
}

/**
 * An object literal that copies one value, then sets fields of its own
 * (`{ ...run, defaultColor: color }`): the value it copies and its fields
 * by name, in source order; undefined for another expression.
 */
export function copiedObjectFields(expression: IrExpression):
    | {
          readonly source: IrExpression;
          readonly fields: ReadonlyMap<string, IrExpression>;
      }
    | undefined {
    const object = unview(expression);
    if (object.kind !== "object-members") return undefined;
    const [first, ...rest] = object.members;
    if (first?.kind !== "spread") return undefined;
    const fields = new Map<string, IrExpression>();
    for (const member of rest) {
        if (member.kind !== "field") return undefined;
        fields.set(object.layout.fields[member.field]!.name, member.value);
    }
    return { source: first.value, fields };
}

/**
 * The values a `for...of` takes where generation knows them: an array
 * literal written in place, or the one a local was declared with, which no
 * read changes (`unchangedLocal`) and no store reaches through
 * (`storedThrough`, `localsStoredThrough`), nor through the loop's local;
 * object literals some of whose fields only the run knows are the partial
 * records of the others (`partialRecords`).
 */
export function knownLoopElements(
    loop: IrStatement & { kind: "for-of" },
    storedThrough: ReadonlySet<IrLocal>,
): readonly GenerationValue[] | undefined {
    const read = unview(loop.iterable);
    // An array literal written in place, which nothing else holds.
    if (read.kind === "array" && !storedThrough.has(loop.local)) {
        const value = generationValue(read);
        return isGenerationList(value) ? value : partialRecords(read);
    }
    if (
        read.kind !== "local" ||
        !unchangedLocal(read.local) ||
        storedThrough.has(read.local) ||
        storedThrough.has(loop.local)
    )
        return undefined;
    const initializer = localInitializer(read.local);
    const value = initializer && generationValue(initializer);
    return isGenerationList(value)
        ? value
        : initializer && partialRecords(unview(initializer));
}

/**
 * The records an object literal's fields generation knows make, whose
 * other fields it does not: read member by member only (`pathMember`), a
 * read of the whole unknown (`generationValue`), so no fold sees a record
 * missing a field the run holds.
 */
const partialRecordValues = new WeakSet<object>();
const presentScalarValues = new WeakSet<object>();

/** Marks a non-nullish runtime scalar sentinel: `generationValue` stays unknown, `=== undefined`/`== null` settle to false. */
export function markPresentScalar(): GenerationValue {
    const sentinel = {};
    presentScalarValues.add(sentinel);
    return sentinel;
}

/** Whether `value` is a marked present-scalar sentinel (`markPresentScalar`). */
function isPresentScalar(value: unknown): boolean {
    return (
        typeof value === "object" &&
        value !== null &&
        presentScalarValues.has(value)
    );
}

/** Marks `record` as a partial generation record: its known members resolve, its whole read stays unknown, and its truthiness is `true`. */
export function markPartialRecord<T extends object>(record: T): T {
    partialRecordValues.add(record);
    return record;
}

/** Whether `value` is a marked partial generation record (`markPartialRecord`). */
export function isPartialRecord(value: unknown): boolean {
    return (
        typeof value === "object" &&
        value !== null &&
        partialRecordValues.has(value)
    );
}

/**
 * An array literal of object literals as the partial records generation
 * knows of its elements (`partialRecordValues`): a loop over rows that mix
 * values generation knows with ones the run makes (`{ op: "union", label }`)
 * reads the known ones per element. Undefined for another list.
 */
function partialRecords(
    list: IrExpression,
): readonly GenerationValue[] | undefined {
    if (list.kind !== "array" || list.elements.some((each) => each.spread))
        return undefined;
    const records: GenerationValue[] = [];
    for (const element of list.elements) {
        const object = unview(element.value);
        if (object.kind !== "object") return undefined;
        const record: Record<string, GenerationValue> = {};
        for (const [index, field] of object.layout.fields.entries()) {
            const part = object.fields[index];
            const value = part ? generationValue(part) : UNKNOWN_AT_GENERATION;
            if (value !== UNKNOWN_AT_GENERATION) record[field.name] = value;
        }
        partialRecordValues.add(record);
        records.push(record);
    }
    return records;
}

/**
 * The engine's sample count from the count `createEngine` names
 * (`knownEngineSampleCount`).
 */
function engineSamples(named: 1 | 4 | undefined): 1 | 4 | undefined {
    return knownEngineSampleCount(
        named === undefined ? {} : { msaaSamples: named },
    );
}

/**
 * The sample count of the engine a value is (`engine.msaaSamples`): a
 * local never reassigned holding `await createEngine(...)`, whose options
 * name 1 or 4 or none (`engineSamples`), or another such local; a
 * parameter every call site passes engines of one count
 * (`parameterArguments`). Undefined for anything else.
 */
function engineSampleCount(value: IrExpression): 1 | 4 | undefined {
    const read = unview(value);
    if (
        read.kind !== "local" ||
        read.local.reassigned ||
        readingLocals.has(read.local)
    )
        return undefined;
    readingLocals.add(read.local);
    try {
        const passed = getParameterArguments(read.local);
        if (passed) {
            const [first, ...rest] = passed.map(engineSampleCount);
            return rest.every((count) => count === first) ? first : undefined;
        }
        const initializer = localInitializer(read.local);
        const awaited = initializer && unview(initializer);
        const made =
            awaited?.kind === "await" ? unview(awaited.value) : awaited;
        if (made?.kind !== "call" || engineCallName(made) !== "createEngine")
            return initializer && engineSampleCount(initializer);
        const options = made.arguments[1];
        const named = options && objectField(options.value, "msaaSamples");
        const count = named === undefined ? undefined : generationValue(named);
        const samples =
            typeof count === "number" && isSampleCount(count)
                ? count
                : undefined;
        return options?.spread ||
            (options && unview(options.value).kind !== "object") ||
            (named !== undefined && samples === undefined)
            ? undefined
            : engineSamples(samples);
    } finally {
        readingLocals.delete(read.local);
    }
}

/** Whether a value is the call of an engine operation returning its detach function (`EngineOperation.detach`). */
export function detachCall(value: IrExpression): boolean {
    const name = engineCallName(unview(value));
    return name !== undefined && engineOperation(name)?.detach === true;
}

/** The pinned export an engine constant reads (`spriteBlendAlpha`), or undefined for any other expression. */
export function engineConstantName(
    expression: IrExpression,
): string | undefined {
    const read = unview(expression);
    if (read.kind !== "global") return undefined;
    const [module, name] = read.name.split("#");
    return module === PINNED_PACKAGE ? name : undefined;
}

/**
 * The engine a call of a program function creates as its first argument
 * (`run(await createEngine(canvas))`), held in a local of its own declared
 * just before the call, as `engineLocal` finds the program's engine: the
 * callee is a function, so nothing runs between the two.
 */
function hoistEngineArguments(program: IrProgram): void {
    let next = freshLocalId(program);
    for (const fn of program.functions) {
        const hoist = (block: IrBlock): void => {
            const statements = block.statements;
            for (let at = 0; at < statements.length; at++) {
                const statement = statements[at]!;
                for (const nested of nestedBlocks(statement)) hoist(nested);
                const value =
                    statement.kind === "declare"
                        ? statement.initializer
                        : statement.kind === "expression" ||
                            statement.kind === "return"
                          ? statement.value
                          : undefined;
                const awaited = value?.kind === "await" ? value : undefined;
                const call = awaited?.value ?? value;
                const created =
                    call?.kind === "call" ? call.arguments[0] : undefined;
                if (
                    call?.kind !== "call" ||
                    call.callee.kind !== "function" ||
                    !created ||
                    created.spread
                )
                    continue;
                const creation = unview(created.value);
                if (
                    engineCallName(
                        creation.kind === "await"
                            ? unview(creation.value)
                            : creation,
                    ) !== "createEngine"
                )
                    continue;
                const local: IrLocal = {
                    id: next++,
                    name: "engine",
                    type: created.value.type,
                    declaration: created.value.node,
                    function: fn,
                    captured: false,
                    reassigned: false,
                };
                fn.locals.push(local);
                const hoisted: IrExpression = {
                    ...call,
                    arguments: [
                        {
                            ...created,
                            value: {
                                kind: "local",
                                local,
                                node: created.value.node,
                                type: created.value.type,
                            },
                        },
                        ...call.arguments.slice(1),
                    ],
                };
                const replaced = awaited
                    ? { ...awaited, value: hoisted }
                    : hoisted;
                statements.splice(
                    at,
                    1,
                    { kind: "declare", local, initializer: created.value },
                    statement.kind === "declare"
                        ? { ...statement, initializer: replaced }
                        : statement.kind === "return"
                          ? { ...statement, value: replaced }
                          : { kind: "expression", value: replaced },
                );
                at++;
            }
        };
        hoist(fn.body);
    }
}

/**
 * A local declared without the engine and assigned it once, by an
 * expression statement of the function declaring it (`let engine = null;
 * ... engine = await createEngine(canvas)`): that statement declares a
 * local of its own holding the creation, the program's engine
 * (`engineLocal`), which every read of the first one reads; emission
 * spells a read past the block declaring it through the stored engine
 * (`engineReference`).
 */
function declareAssignedEngine(program: IrProgram): boolean {
    let changed = false;
    // Each local's writes: its declaration's value, its stores.
    const writes = new Map<IrLocal, number>();
    const wrote = (local: IrLocal): void => {
        writes.set(local, (writes.get(local) ?? 0) + 1);
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                (expression.kind === "assign" ||
                    expression.kind === "update") &&
                expression.target.kind === "local"
            )
                wrote(expression.target.local);
        });
    const creation = (value: IrExpression): boolean => {
        const created = unview(value);
        return (
            engineCallName(
                created.kind === "await" ? unview(created.value) : created,
            ) === "createEngine"
        );
    };
    let next = freshLocalId(program);
    for (const fn of program.functions) {
        // The locals `fn` declares with no value or an absent one.
        const declaredAbsent = new Set<IrLocal>();
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    (!statement.initializer ||
                        generationValue(statement.initializer) === null ||
                        generationValue(statement.initializer) === undefined)
                )
                    declaredAbsent.add(statement.local);
            },
        );
        const engines = new Map<IrLocal, IrLocal>();
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "expression") return undefined;
            const store = unview(statement.value);
            if (
                store.kind !== "assign" ||
                store.operator !== undefined ||
                store.target.kind !== "local" ||
                !declaredAbsent.has(store.target.local) ||
                writes.get(store.target.local) !== 1 ||
                !creation(store.value)
            )
                return undefined;
            const assigned = store.target.local;
            const local: IrLocal = {
                id: next++,
                name: assigned.name,
                type: store.value.type,
                declaration: store.node,
                function: fn,
                captured: assigned.captured,
                reassigned: false,
            };
            fn.locals.push(local);
            engines.set(assigned, local);
            return { kind: "declare", local, initializer: store.value };
        });
        if (engines.size === 0) continue;
        changed = true;
        for (const each of program.functions)
            rewriteFunction(each, (expression) => {
                const engine =
                    expression.kind === "local"
                        ? engines.get(expression.local)
                        : undefined;
                return engine && { ...expression, local: engine };
            });
    }
    return changed;
}

/**
 * The locals `createEngine`'s results are declared in across distinct
 * functions, their awaits settled or not; refuses two engines declared in
 * the same function.
 */
function engineLocals(program: IrProgram): Set<IrLocal> {
    const found = new Set<IrLocal>();
    for (const fn of program.functions) {
        let inFunction: IrLocal | undefined;
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (statement.kind !== "declare" || !statement.initializer)
                    return;
                const created = unview(statement.initializer);
                if (
                    engineCallName(
                        created.kind === "await"
                            ? unview(created.value)
                            : created,
                    ) !== "createEngine"
                )
                    return;
                const site = statement.initializer.node;
                if (inFunction)
                    return refusalUnit(
                        undefined,
                        () =>
                            refuse(
                                site,
                                "A program creating a second engine is not spelled yet.",
                            ),
                        () => undefined,
                    );
                inFunction = statement.local;
                found.add(statement.local);
            },
        );
    }
    return found;
}

/**
 * The first await of `fn` the engine stage does not settle (one not of
 * an engine operation the runtime completes before it returns), which
 * keeps `fn` asynchronous; undefined when `fn` has none.
 */
export function unsettledAwait(
    fn: IrFunction,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    let found: IrExpression | undefined;
    walkFunction(fn, (expression) => {
        if (
            !found &&
            expression.kind === "await" &&
            !settledAwait(expression, checker)
        )
            found = expression;
    });
    return found;
}

/** Audio operations that settle synchronously in place when directly awaited. */
const SETTLED_IN_PLACE_AUDIO = new Set([
    "createAudioEngineAsync",
    "createSoundSourceAsync",
]);

/** Engine calls whose enclosing await was dropped so they run settled in place. */
const settledInPlaceAudioCalls = new WeakSet<IrExpression>();

/** Whether `expression` is an audio operation whose await settled in place. */
export function isSettledInPlaceAudio(expression: IrExpression): boolean {
    return settledInPlaceAudioCalls.has(expression);
}

/**
 * The operation an expression awaits, when it is an engine operation the
 * runtime completes before it returns (or an audio operation settled in place):
 * settled, it has the await's type (the operation's result, not its promise).
 */
function settledAwait(
    expression: IrExpression,
    checker: ts.TypeChecker,
    commit = false,
): IrExpression | undefined {
    if (expression.kind !== "await") return undefined;
    // An engine operation the runtime completes before it returns, an audio
    // operation that settles in place, or a call of a program helper the stage
    // made synchronous (`settledHelpers`).
    const settled = (value: IrExpression, type: ts.Type | undefined) => {
        const name = engineCallName(value);
        const helper = name === undefined ? programCallee(value) : undefined;
        const inPlaceAudio =
            name !== undefined &&
            (SETTLED_IN_PLACE_AUDIO.has(name) ||
                name === "unlockAudioEngineAsync");
        const completes =
            name !== undefined
                ? engineOperation(name)?.synchronous === true || inPlaceAudio
                : helper !== undefined && settledHelpers.has(helper);
        if (!completes || type === undefined) return undefined;
        const rewritten = { ...value, type };
        if (commit && inPlaceAudio) settledInPlaceAudioCalls.add(rewritten);
        return rewritten;
    };
    // `await Promise.all([op, ...])` over operations the runtime completes
    // before they return: the array of their results, in order; an element
    // `op.then(fn)` whose reaction runs at once, `fn`'s (`settledReaction`).
    const all = expression.value;
    if (
        all.kind === "call" &&
        all.callee.kind === "intrinsic" &&
        all.callee.name === "Promise.all" &&
        all.callee.receiver === undefined &&
        all.arguments.length === 1 &&
        !all.arguments[0]!.spread
    ) {
        const list = all.arguments[0]!.value;
        if (list.kind !== "array") return undefined;
        const elements: IrArgument[] = [];
        for (const element of list.elements) {
            const type = element.spread
                ? undefined
                : checker.getAwaitedType(element.value.type);
            const value = element.spread
                ? undefined
                : (settled(element.value, type) ??
                  settledReaction(element.value, type, checker, settled));
            if (!value) return undefined;
            elements.push({ spread: false, value });
        }
        return { ...list, type: expression.type, elements };
    }
    return settled(expression.value, expression.type);
}

/**
 * Per program (by its checker), whether the reactions a `then` call
 * registers may run at once, ahead of the code after it
 * (`reactionOrderIsUnobservable`): the stage's
 * `order`.
 */
const reactionsAtOnce = new WeakMap<
    ts.TypeChecker,
    (call: ts.CallExpression) => boolean
>();

/**
 * `op(...).then(fn)` over an operation the runtime completes before it
 * returns (`settle`), where its reaction may run at once
 * (`reactionsAtOnce`), `fn` a function literal neither async nor a
 * generator: the call of `fn` with what the operation settles, of the
 * reaction's result `type`.
 */
function settledReaction(
    value: IrExpression,
    type: ts.Type | undefined,
    checker: ts.TypeChecker,
    settle: (
        value: IrExpression,
        type: ts.Type | undefined,
    ) => IrExpression | undefined,
): IrExpression | undefined {
    const promise =
        value.kind === "call" &&
        value.callee.kind === "intrinsic" &&
        value.callee.name === "Promise.prototype.then"
            ? value.callee.receiver
            : undefined;
    const reaction =
        value.kind === "call" &&
        value.arguments.length === 1 &&
        !value.arguments[0]!.spread
            ? value.arguments[0]!.value
            : undefined;
    const fn = reaction && unview(reaction);
    const settled =
        promise && settle(promise, checker.getAwaitedType(promise.type));
    return settled &&
        type &&
        reaction &&
        fn?.kind === "closure" &&
        !fn.function.async &&
        !fn.function.generator &&
        ts.isCallExpression(value.node) &&
        reactionsAtOnce.get(checker)?.(value.node)
        ? {
              node: value.node,
              type,
              kind: "call",
              callee: { kind: "value", value: reaction },
              arguments: [{ spread: false, value: settled }],
              optional: false,
          }
        : undefined;
}

/** The async program helpers `settleAwaitedHelpers` made synchronous. */
const settledHelpers = new WeakSet<IrFunction>();

/**
 * Makes synchronous each async program function (not the entry) whose every
 * await settles (`settleAwaits`), every call of which the program awaits
 * and none takes as a value, or whose every call starts an activation that
 * may run to its end where it starts (`startedAtOnce`, where the program's
 * surface canvases allow it outside a realm: `surfaceCanvasesOutsideRealm`),
 * and none of whose
 * returns hands back a promise: innermost first, so the awaits of its calls
 * settle in turn (`settledAwait`). As a synchronous await, nothing else
 * runs while one is pending. The awaits settled in them.
 */
function settleAwaitedHelpers(
    program: IrProgram,
    checker: ts.TypeChecker,
    order: ReactionOrderContext | undefined,
): readonly ts.Node[] {
    const settled: ts.Node[] = [];
    // An activation run where it starts may leave the program outside a
    // realm: only where its surface canvases are read as one spells them.
    const started =
        order && surfaceCanvasesOutsideRealm(program) ? order : undefined;
    // Inside an async function, `return Promise.all(...)` implicitly awaits
    // the promise before resolving the function's return promise; making that
    // `await` explicit lets both `onlyAwaited` and `settleAwaits` settle it.
    for (const fn of program.functions) {
        if (!fn.async || fn.generator) continue;
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "return" || !statement.value)
                return undefined;
            const returned = unview(statement.value);
            if (
                returned.kind !== "call" ||
                returned.callee.kind !== "intrinsic" ||
                returned.callee.name !== "Promise.all" ||
                returned.callee.receiver !== undefined
            )
                return undefined;
            const awaited = checker.getAwaitedType(returned.type);
            if (!awaited) return undefined;
            return {
                kind: "return",
                value: {
                    node: returned.node,
                    type: awaited,
                    kind: "await",
                    value: statement.value,
                },
            };
        });
    }
    const asyncCalls = buildAsyncCallIndex(program, checker);
    for (let changed = true; changed;) {
        changed = false;
        for (const fn of program.functions) {
            if (
                !fn.async ||
                fn.generator ||
                fn === program.entry ||
                returnsPromise(fn, checker) ||
                !(
                    asyncCalls.onlyAwaited(fn) ||
                    (started && asyncCalls.startedAtOnce(fn, started))
                )
            )
                continue;
            const awaited = checker.getAwaitedType(fn.returnType);
            if (!awaited) continue;
            const inner = settleAwaits(fn, checker);
            if (!inner) continue;
            fn.returnType = awaited;
            settledHelpers.add(fn);
            settled.push(...inner);
            changed = true;
        }
    }
    return settled;
}

/**
 * Single-pass index of async function holders, calls, awaited calls and
 * statement-level starts, replacing per-function whole-program walks in
 * `onlyAwaited` and `startedAtOnce`.
 */
function buildAsyncCallIndex(
    program: IrProgram,
    checker: ts.TypeChecker,
): {
    onlyAwaited(fn: IrFunction): boolean;
    startedAtOnce(fn: IrFunction, order: ReactionOrderContext): boolean;
} {
    const candidates = new Set(
        program.functions.filter(
            (fn) => fn.async && !fn.generator && fn !== program.entry,
        ),
    );
    const methodOwner = new Map<
        IrFunction,
        { readonly cls: IrClass; readonly name: string }
    >();
    const classOfFn = new Map<IrFunction, IrClass>();
    const methodByClassAndName = new Map<IrClass, Map<string, IrFunction>>();
    for (const cls of program.classes) {
        if (cls.construct) classOfFn.set(cls.construct, cls);
        for (const [name, methodFn] of cls.methods) {
            classOfFn.set(methodFn, cls);
            if (
                candidates.has(methodFn) &&
                soleClassMethod(cls, name, program.classes) === methodFn
            ) {
                methodOwner.set(methodFn, { cls, name });
                let byName = methodByClassAndName.get(cls);
                if (!byName) {
                    byName = new Map<string, IrFunction>();
                    methodByClassAndName.set(cls, byName);
                }
                byName.set(name, methodFn);
            }
        }
        for (const accessor of cls.accessors.values()) {
            if (accessor.get) classOfFn.set(accessor.get, cls);
            if (accessor.set) classOfFn.set(accessor.set, cls);
        }
    }
    const methodDeclToFn = new Map<ts.Node, IrFunction>();
    for (const fn of methodOwner.keys()) methodDeclToFn.set(fn.declaration, fn);
    const holderOwner = new Map<IrLocal, IrFunction>();
    const holderInits = new Set<IrExpression>();
    const closureCount = new Map<IrFunction, number>();
    const holderReadCount = new Map<IrFunction, number>();
    const directCallsCount = new Map<IrFunction, number>();
    const valueCallsCount = new Map<IrFunction, number>();
    const holderCallsCount = new Map<IrFunction, number>();
    const awaitedCount = new Map<IrFunction, number>();
    const startedList = new Map<IrFunction, IrExpression[]>();
    const startedHolderCalls = new Map<IrFunction, number>();
    const methodEscapeCount = new Map<IrFunction, number>();
    const inc = (map: Map<IrFunction, number>, fn: IrFunction) =>
        map.set(fn, (map.get(fn) ?? 0) + 1);

    // Pass 1: collect non-reassigned locals initialized with a candidate closure.
    for (const each of program.functions)
        walkFunction(
            each,
            () => undefined,
            (statement) => {
                if (statement.kind !== "declare" || !statement.initializer)
                    return;
                const value = unview(statement.initializer);
                if (
                    value.kind === "closure" &&
                    candidates.has(value.function) &&
                    !statement.local.reassigned
                ) {
                    holderOwner.set(statement.local, value.function);
                    holderInits.add(value);
                }
            },
        );

    const calleeFn = (value: IrExpression): IrFunction | undefined => {
        if (value.kind !== "call") return undefined;
        if (
            value.callee.kind === "function" &&
            candidates.has(value.callee.function)
        )
            return value.callee.function;
        if (value.callee.kind === "value") {
            const target = unview(value.callee.value);
            if (target.kind === "closure" && candidates.has(target.function))
                return target.function;
            if (target.kind === "local") return holderOwner.get(target.local);
        }
        return undefined;
    };

    // Pass 2: count all occurrences, calls, awaited calls and statement starts.
    for (const each of program.functions)
        walkFunction(
            each,
            (expression) => {
                if (
                    expression.kind === "closure" &&
                    candidates.has(expression.function) &&
                    !holderInits.has(expression)
                )
                    inc(closureCount, expression.function);
                else if (expression.kind === "local") {
                    const owner = holderOwner.get(expression.local);
                    if (owner) inc(holderReadCount, owner);
                } else if (
                    expression.kind === "property" &&
                    methodDeclToFn.size > 0 &&
                    ts.isPropertyAccessExpression(expression.node)
                ) {
                    const sym = checker.getSymbolAtLocation(
                        expression.node.name,
                    );
                    for (const decl of sym?.declarations ?? []) {
                        const m = methodDeclToFn.get(decl);
                        if (m) inc(methodEscapeCount, m);
                    }
                } else if (expression.kind === "call") {
                    if (
                        expression.callee.kind === "function" &&
                        candidates.has(expression.callee.function)
                    ) {
                        inc(directCallsCount, expression.callee.function);
                    } else if (expression.callee.kind === "value") {
                        const target = unview(expression.callee.value);
                        if (
                            target.kind === "closure" &&
                            candidates.has(target.function)
                        )
                            inc(valueCallsCount, target.function);
                        else if (target.kind === "local") {
                            const owner = holderOwner.get(target.local);
                            if (owner) inc(holderCallsCount, owner);
                        }
                    }
                } else if (expression.kind === "await") {
                    const operand = unview(expression.value);
                    const direct = calleeFn(operand);
                    if (direct) inc(awaitedCount, direct);
                    const list =
                        operand.kind === "call" &&
                        operand.callee.kind === "intrinsic" &&
                        operand.callee.name === "Promise.all" &&
                        operand.callee.receiver === undefined &&
                        operand.arguments.length === 1 &&
                        !operand.arguments[0]!.spread
                            ? operand.arguments[0]!.value
                            : undefined;
                    if (list?.kind === "array")
                        for (const element of list.elements) {
                            if (element.spread) continue;
                            const elemFn = calleeFn(element.value);
                            if (elemFn) inc(awaitedCount, elemFn);
                        }
                }
            },
            (statement) => {
                if (statement.kind !== "expression") return;
                const value = unview(statement.value);
                const call =
                    value.kind === "unary" && value.operator === "void"
                        ? unview(value.operand)
                        : value;
                if (call.kind !== "call") return;
                let owner: IrFunction | undefined;
                if (
                    call.callee.kind === "function" &&
                    candidates.has(call.callee.function)
                ) {
                    owner = call.callee.function;
                } else if (call.callee.kind === "value") {
                    const target = unview(call.callee.value);
                    if (target.kind === "local") {
                        owner = holderOwner.get(target.local);
                        if (owner) inc(startedHolderCalls, owner);
                    }
                } else if (
                    call.callee.kind === "method" &&
                    !call.callee.optional &&
                    unview(call.callee.receiver).kind === "this"
                ) {
                    const cls = classOfFn.get(each);
                    const methodFn = cls
                        ? methodByClassAndName.get(cls)?.get(call.callee.name)
                        : undefined;
                    if (
                        methodFn &&
                        ts.isCallExpression(call.node) &&
                        calledFunction(checker, call.node) ===
                            methodFn.declaration
                    )
                        owner = methodFn;
                }
                if (owner) {
                    const list = startedList.get(owner);
                    if (list) list.push(call);
                    else startedList.set(owner, [call]);
                }
            },
        );

    return {
        onlyAwaited(fn: IrFunction): boolean {
            const direct = directCallsCount.get(fn) ?? 0;
            const immediate = valueCallsCount.get(fn) ?? 0;
            const viaHolder = holderCallsCount.get(fn) ?? 0;
            const totalCalls = direct + immediate + viaHolder;
            if (totalCalls === 0) return false;
            // Every non-init closure must be an immediate call; every holder
            // read must be a call through that holder.
            if ((closureCount.get(fn) ?? 0) !== immediate) return false;
            if ((holderReadCount.get(fn) ?? 0) !== viaHolder) return false;
            return totalCalls === (awaitedCount.get(fn) ?? 0);
        },
        startedAtOnce(fn: IrFunction, order: ReactionOrderContext): boolean {
            const declaration = fn.declaration;
            if (!isSupportedFunction(declaration)) return false;
            const started = startedList.get(fn);
            if (!started || started.length === 0) return false;
            if (methodOwner.has(fn)) {
                if ((methodEscapeCount.get(fn) ?? 0) !== 0) return false;
                const callers = ts.isMethodDeclaration(declaration)
                    ? order.evaluationOrder.methodCallers(declaration)
                    : undefined;
                if (!callers || callers.length !== started.length) return false;
                return started.every(
                    (call) =>
                        ts.isCallExpression(call.node) &&
                        activationOrderIsUnobservable(
                            order,
                            call.node,
                            declaration,
                        ),
                );
            }
            // No non-init closure reads, every holder read accounted for by a
            // started call, and every call is one of the started calls.
            if ((closureCount.get(fn) ?? 0) !== 0) return false;
            const totalCalls =
                (directCallsCount.get(fn) ?? 0) +
                (holderCallsCount.get(fn) ?? 0);
            if (totalCalls !== started.length) return false;
            if (
                (holderReadCount.get(fn) ?? 0) !==
                (startedHolderCalls.get(fn) ?? 0)
            )
                return false;
            return started.every(
                (call) =>
                    ts.isCallExpression(call.node) &&
                    activationOrderIsUnobservable(
                        order,
                        call.node,
                        declaration,
                    ),
            );
        },
    };
}

/** A store on an engine object (a mesh's material), which the reach records where it knows the object. */
export function engineStore(expression: IrExpression): boolean {
    return (
        expression.kind === "assign" &&
        expression.target.kind === "property" &&
        engineHandleKind(unview(expression.target.object).type) !== undefined
    );
}

/**
 * The functions running engine operations: calling one, storing on an
 * engine object (`engineStore`), or calling or constructing a function
 * that does.
 */
export function functionsRunningEngine(program: IrProgram): Set<IrFunction> {
    const callees = new Map<IrFunction, Set<IrFunction>>();
    const running = new Set<IrFunction>();
    for (const fn of program.functions) {
        const called = new Set<IrFunction>();
        walkFunction(fn, (expression) => {
            if (
                engineCallName(expression) !== undefined ||
                engineStore(expression)
            )
                running.add(fn);
            else if (programCallee(expression))
                called.add(programCallee(expression)!);
            else if (expression.kind === "new" && expression.class.construct)
                called.add(expression.class.construct);
        });
        callees.set(fn, called);
    }
    for (let grew = true; grew;) {
        grew = false;
        for (const [fn, called] of callees)
            if (
                !running.has(fn) &&
                [...called].some((each) => running.has(each))
            ) {
                running.add(fn);
                grew = true;
            }
    }
    return running;
}

/** Whether a return of `fn`'s own body hands back a value its awaiter would unwrap. */
function returnsPromise(fn: IrFunction, checker: ts.TypeChecker): boolean {
    let promise = false;
    walker(
        () => undefined,
        (statement) => {
            if (
                statement.kind === "return" &&
                statement.value &&
                checker.getAwaitedType(statement.value.type) !==
                    statement.value.type
            )
                promise = true;
        },
    ).block(fn.body);
    return promise;
}

/**
 * Makes `fn` synchronous when every await of its body awaits an engine
 * operation the runtime completes before it returns, dropping them; the
 * awaits it settled, or undefined when one does not settle (it stays
 * async).
 */
function settleAwaits(
    fn: IrFunction,
    checker: ts.TypeChecker,
): readonly ts.Node[] | undefined {
    let awaits = 0;
    walkFunction(fn, (expression) => {
        if (expression.kind === "await") awaits++;
    });
    // A frame yield emission places: at the top level of a body that runs
    // startEngine (`isFrameYieldStatement`).
    const startsEngine = fn.body.statements.some(isEngineStartStatement);
    const yields = new Set(startsEngine ? fn.body.statements : []);
    const settleable: IrExpression[] = [];
    countBlocks(fn.body, (statement) =>
        settleStatement(statement, settleable, checker, yields, false),
    );
    if (settleable.length !== awaits) return undefined;
    const settledAwaits: IrExpression[] = [];
    rewriteBlocks(fn.body, (statement) =>
        settleStatement(statement, settledAwaits, checker, yields, true),
    );
    fn.async = false;
    return settledAwaits.map((expression) => expression.node);
}

/**
 * `main().catch(reporter)` at the top level of a program without an
 * engine, whose reporter only reports (`hasOnlyReportingEffects`: a
 * dataset error, a diagnostic element, the console): the call alone, the native uncaught-error report
 * standing in, its reporter's functions gone.
 */
function dropEntryReporter(program: IrProgram, checker: ts.TypeChecker): void {
    const statements = program.entry.body.statements;
    for (const [index, statement] of statements.entries()) {
        if (statement.kind !== "expression") continue;
        const value = statement.value;
        const promise =
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.name === "Promise.prototype.catch"
                ? value.callee.receiver
                : undefined;
        const [handler] = value.kind === "call" ? value.arguments : [];
        const reporter =
            handler && !handler.spread ? unview(handler.value) : undefined;
        if (
            promise?.kind !== "call" ||
            promise.callee.kind !== "function" ||
            !promise.callee.function.async ||
            value.kind !== "call" ||
            value.arguments.length !== 1 ||
            reporter?.kind !== "closure" ||
            !ts.isExpression(reporter.function.declaration) ||
            !hasOnlyReportingEffects(checker, reporter.function.declaration, {
                ownedRejection: true,
                allowReportingDom: true,
                isUnobservedWrite: () => false,
            })
        )
            continue;
        statements[index] = { kind: "expression", value: promise };
        dropUnreachedFunctions(program, [value]);
        return;
    }
}

/**
 * `main().catch(handler)`, `main();` or `void main();` at the top level,
 * made synchronous when `settle` and its awaits all settle; the entry
 * may be a helper called with
 * arguments (`runScene(options).catch(handler)`), none spread.
 */
function settleEntryWrapper(
    program: IrProgram,
    checker: ts.TypeChecker,
    settle: boolean,
): { function: IrFunction; settled: readonly ts.Node[] } | undefined {
    // A top-level call, or the one call of the block a settled test left
    // (`if (canvas) void scene(canvas);`, the page canvas holding:
    // `pageCanvasRead`), or inside a synchronous single-call entry helper
    // (`runNumberedScene(startScene)`).
    const collectSites = (
        list: IrStatement[],
        helperArgs: readonly IrExpression[] = [],
        paramClosures: ReadonlyMap<IrLocal, IrFunction> = new Map(),
    ): {
        statements: IrStatement[];
        index: number;
        helperArgs: readonly IrExpression[];
        paramClosures: ReadonlyMap<IrLocal, IrFunction>;
    }[] =>
        list.flatMap((statement, index, statements) =>
            statement.kind === "block" && statement.body.statements.length === 1
                ? [
                      {
                          statements: statement.body.statements,
                          index: 0,
                          helperArgs,
                          paramClosures,
                      },
                  ]
                : [{ statements, index, helperArgs, paramClosures }],
        );
    const sites = collectSites(program.entry.body.statements);
    for (const { statements, index } of [...sites]) {
        const statement = statements[index]!;
        if (statement.kind !== "expression") continue;
        const call = unview(statement.value);
        if (
            call.kind === "call" &&
            call.callee.kind === "function" &&
            !call.callee.function.async &&
            !call.callee.function.generator &&
            !calledElsewhere(program, call.callee.function, call)
        ) {
            const ignoredClosures: IrExpression[] = [];
            const paramClosures = new Map<IrLocal, IrFunction>();
            call.callee.function.parameters.forEach((parameter, paramIndex) => {
                const arg = call.arguments[paramIndex];
                if (
                    !arg ||
                    arg.spread ||
                    parameter.rest ||
                    parameter.local.reassigned
                )
                    return;
                const found = callbackFunction(arg.value, program);
                if (found) paramClosures.set(parameter.local, found);
            });
            for (const arg of call.arguments) {
                const value = unview(arg.value);
                if (value.kind === "closure") ignoredClosures.push(value);
                else if (value.kind === "local" && !value.local.reassigned) {
                    let count = 0;
                    for (const each of program.functions)
                        walkFunction(each, (expr) => {
                            if (
                                expr.kind === "local" &&
                                expr.local === value.local
                            )
                                count++;
                        });
                    const init =
                        count === 1 ? localInitializer(value.local) : undefined;
                    const initValue = init && unview(init);
                    if (initValue?.kind === "closure")
                        ignoredClosures.push(initValue);
                }
            }
            sites.push(
                ...collectSites(
                    call.callee.function.body.statements,
                    ignoredClosures,
                    paramClosures,
                ),
            );
        }
    }
    for (const { statements, index, helperArgs, paramClosures } of sites) {
        const statement = statements[index]!;
        if (statement.kind !== "expression") continue;
        const value = statement.value;
        const voided =
            value.kind === "unary" && value.operator === "void"
                ? value.operand
                : value;
        const uncaught =
            voided.kind === "call" &&
            voided.callee.kind === "intrinsic" &&
            voided.callee.name === "Promise.prototype.catch"
                ? voided.callee.receiver
                : voided;
        let call = uncaught;
        let fulfilled: IrFunction | undefined;
        if (
            uncaught?.kind === "call" &&
            uncaught.callee.kind === "intrinsic" &&
            uncaught.callee.name === "Promise.prototype.then" &&
            (uncaught.arguments.length === 1 ||
                uncaught.arguments.length === 2) &&
            !uncaught.arguments[0]!.spread &&
            !uncaught.arguments[1]?.spread
        ) {
            const onFulfilled = unview(uncaught.arguments[0]!.value);
            if (
                onFulfilled.kind === "closure" &&
                !onFulfilled.function.async &&
                !onFulfilled.function.generator &&
                onFulfilled.function.parameters.length === 0
            ) {
                call = uncaught.callee.receiver;
                fulfilled = onFulfilled.function;
            } else if (
                !settle ||
                (uncaught.arguments.length === 2 &&
                    onFulfilled.kind === "constant" &&
                    (onFulfilled.value === undefined ||
                        onFulfilled.value === null))
            ) {
                call = uncaught.callee.receiver;
            }
        }
        const calleeValue =
            call?.kind === "call" && call.callee.kind === "value"
                ? unview(call.callee.value)
                : undefined;
        const fn = call
            ? (programCallee(call) ??
              (calleeValue?.kind === "local"
                  ? paramClosures.get(calleeValue.local)
                  : undefined))
            : undefined;
        if (
            !call ||
            call.kind !== "call" ||
            !fn ||
            call.arguments.some((argument) => argument.spread)
        )
            continue;
        if (
            !fn.async ||
            fn.generator ||
            !reachesEngineOperation(fn) ||
            calledElsewhere(program, fn, call, helperArgs)
        )
            continue;
        // Every await must settle, or none is: the function stays async,
        // its call as written (a realm program), and so does one whose
        // rejection handler goes on with the engine instead of reporting.
        const recovers = [
            ...(uncaught !== voided && voided.kind === "call"
                ? voided.arguments
                : []),
            // `.then(onFulfilled, onRejected)`.
            ...(call !== uncaught && uncaught?.kind === "call"
                ? uncaught.arguments.slice(1)
                : []),
        ].some((argument) => {
            const handler = callbackFunction(argument.value, program);
            return handler !== undefined && reachesEngineOperation(handler);
        });
        const settled =
            settle && !recovers ? settleAwaits(fn, checker) : undefined;
        if (!settled) return { function: fn, settled: [] };
        // Its call yields what its promise held (`Promise<void>` is `void`).
        const awaited = checker.getAwaitedType(fn.returnType);
        if (!awaited)
            refuse(
                fn.declaration,
                "An entry wrapper whose result the checker cannot unwrap.",
            );
        const readBefore =
            call.callee.kind === "function" ? undefined : localReads(program);
        fn.returnType = awaited;
        const settledCall: IrExpression =
            call.callee.kind === "function"
                ? call
                : {
                      node: call.node,
                      type: awaited,
                      kind: "call",
                      callee: { kind: "function", function: fn },
                      arguments: call.arguments,
                      optional: false,
                  };
        const replacement: IrStatement[] = [
            { kind: "expression", value: settledCall },
        ];
        if (fulfilled) {
            replacement.push({
                kind: "expression",
                value: {
                    node: uncaught!.node,
                    type: fulfilled.returnType,
                    kind: "call",
                    callee: { kind: "function", function: fulfilled },
                    arguments: [],
                    optional: false,
                },
            });
        }
        statements.splice(index, 1, ...replacement);
        if (readBefore)
            dropUnreadArguments(
                program,
                checker,
                readBefore,
                (argument) => callbackFunction(argument, program) !== undefined,
            );
        // The handler reported the wrapper's rejection in the browser; the
        // native uncaught-error report stands in, so its functions go.
        if (value !== settledCall) dropUnreachedFunctions(program, [value]);
        return { function: fn, settled };
    }
    return undefined;
}

/**
 * Removes the function declarations nothing calls or reads (a shared
 * module's export the entry does not use), with the functions only they
 * hold: only a call by name or a read as a value (`referencedFunctions`)
 * runs a declared function.
 */
export function dropUncalledDeclarations(program: IrProgram): void {
    dropUnreached(
        program,
        program.functions.filter((fn) =>
            ts.isFunctionDeclaration(fn.declaration),
        ),
    );
}

/**
 * Removes functions referenced only by the expressions and blocks a
 * rewrite dropped. All removals in that pass share the same live roots.
 */
export function dropUnreachedFunctions(
    program: IrProgram,
    dropped: readonly (IrExpression | IrBlock)[],
): void {
    if (dropped.length === 0) return;
    const handlers: IrFunction[] = [];
    const walk = walker((expression) => {
        handlers.push(...referencedFunctions(expression));
    });
    for (const value of dropped) {
        if ("statements" in value) walk.block(value);
        else walk.expression(value);
    }
    dropUnreached(program, handlers);
}

/** Removes those of `functions`, and of what they reach, that nothing left in the program references. */
export function dropUnreached(
    program: IrProgram,
    functions: readonly IrFunction[],
): void {
    if (functions.length === 0) return;
    // A class's members run through its instances and its class, which no
    // call by name reaches: they stand, with what they reach.
    const kept = reachedFunctions([
        ...programRoots(program),
        ...program.functions.filter((fn) => fn.owner !== undefined),
    ]);
    const gone = reachedFunctions(functions);
    program.functions = program.functions.filter(
        (fn) => kept.has(fn) || !gone.has(fn),
    );
}

/** The functions a run starts at: the entry, and the page's startup scripts. */
export function programRoots(program: IrProgram): IrFunction[] {
    return [program.entry, ...program.startup];
}

/**
 * The functions an expression references: a call by name's, a closure's,
 * and an object literal's accessor halves (`get k() {}`, which a read of
 * the object runs).
 */
function referencedFunctions(expression: IrExpression): IrFunction[] {
    if (expression.kind === "closure") return [expression.function];
    if (expression.kind === "call" && expression.callee.kind === "function")
        return [expression.callee.function];
    if (expression.kind === "object-members")
        return expression.members.flatMap((member) =>
            member.kind === "accessor"
                ? [member.get, member.set].filter(
                      (half): half is IrFunction => half !== undefined,
                  )
                : [],
        );
    return [];
}

/**
 * The functions `roots` reach, themselves included, through the calls by
 * name and the closures their bodies hold, the expressions `skipped`
 * answers for aside.
 */
export function reachedFunctions(
    roots: Iterable<IrFunction>,
    skipped?: (expression: IrExpression) => boolean,
): Set<IrFunction> {
    const reached = new Set<IrFunction>();
    const pending = [...roots];
    for (let fn = pending.pop(); fn; fn = pending.pop()) {
        if (reached.has(fn)) continue;
        reached.add(fn);
        walkFunction(fn, (expression) => {
            if (skipped?.(expression)) return;
            for (const target of referencedFunctions(expression))
                if (!reached.has(target)) pending.push(target);
        });
    }
    return reached;
}

/** Whether anything but `call` (and optional forwarded helper arguments) reaches `fn`. */
function calledElsewhere(
    program: IrProgram,
    fn: IrFunction,
    call: IrExpression,
    ignored: readonly IrExpression[] = [],
): boolean {
    let elsewhere = false;
    for (const each of program.functions)
        walkFunction(each, (expression) => {
            if (
                expression !== call &&
                !ignored.includes(expression) &&
                ((expression.kind === "closure" &&
                    expression.function === fn) ||
                    (expression.kind === "call" &&
                        expression.callee.kind === "function" &&
                        expression.callee.function === fn))
            )
                elsewhere = true;
        });
    return elsewhere;
}

/**
 * A statement with the awaits of settled engine operations its value holds
 * dropped, each await recorded in `settled`; undefined when it holds none.
 */
function settleStatement(
    statement: IrStatement,
    settled: IrExpression[],
    checker: ts.TypeChecker,
    yields: ReadonlySet<IrStatement>,
    commit = false,
): IrStatement | undefined {
    // `await <frame yield>;` (`isFrameYield`) where emission places it
    // (`yields`): no value, a frame boundary (`isFrameYieldStatement`).
    const awaited =
        statement.kind === "expression" ? unview(statement.value) : undefined;
    if (
        yields.has(statement) &&
        awaited?.kind === "await" &&
        ts.isExpression(awaited.value.node) &&
        isFrameYield(
            awaited.value.node,
            (expression) => libraryGlobal(checker, expression),
            unwrapExpression,
        )
    ) {
        settled.push(awaited);
        frameYields.set(awaited.node, awaited.value);
        return {
            kind: "expression",
            value: {
                kind: "constant",
                value: undefined,
                node: awaited.node,
                type: checker.getUndefinedType(),
            },
        };
    }
    if (statement.kind === "expression") {
        const value = settleIn(statement.value, settled, checker, commit);
        if (value === statement.value) return undefined;
        // A discarded `await Promise.all([...])` settles to its elements,
        // each a statement run in order.
        const discarded = unview(statement.value).kind === "await";
        return discarded && value.kind === "array"
            ? {
                  kind: "block",
                  body: {
                      statements: value.elements.map((element) => ({
                          kind: "expression",
                          value: element.value,
                      })),
                  },
              }
            : { kind: "expression", value };
    }
    if (statement.kind === "declare" && statement.initializer) {
        const initializer = settleIn(
            statement.initializer,
            settled,
            checker,
            commit,
        );
        return initializer === statement.initializer
            ? undefined
            : { ...statement, initializer };
    }
    // `return await op(...)`: the operation's result, returned.
    if (statement.kind === "return" && statement.value) {
        const value = settleIn(statement.value, settled, checker, commit);
        return value === statement.value ? undefined : { ...statement, value };
    }
    return undefined;
}

/**
 * `expression` with the awaits of settled engine operations dropped, where
 * it is one, or one is an argument of the calls, a stored value or a view
 * it is (`addToScene(scene, await loadGltf(engine, url))`); the same
 * expression when it holds none there.
 */
function settleIn(
    expression: IrExpression,
    settled: IrExpression[],
    checker: ts.TypeChecker,
    commit = false,
): IrExpression {
    const operation = settledAwait(expression, checker, commit);
    if (operation) {
        settled.push(expression);
        return settleIn(operation, settled, checker, commit);
    }
    switch (expression.kind) {
        case "view": {
            const value = settleIn(expression.value, settled, checker, commit);
            return value === expression.value
                ? expression
                : { ...expression, value };
        }
        case "assign": {
            const value = settleIn(expression.value, settled, checker, commit);
            return value === expression.value
                ? expression
                : { ...expression, value };
        }
        case "call": {
            let changed = false;
            const args = expression.arguments.map((argument) => {
                const value = settleIn(
                    argument.value,
                    settled,
                    checker,
                    commit,
                );
                if (value === argument.value) return argument;
                changed = true;
                return { ...argument, value };
            });
            return changed ? { ...expression, arguments: args } : expression;
        }
        default:
            return expression;
    }
}

/** Whether a rewrite's answer is a list of statements, not one. */
function isStatementList(
    answer: IrStatement | readonly IrStatement[],
): answer is readonly IrStatement[] {
    return Array.isArray(answer);
}

/**
 * Rewrites every statement `rewrite` answers for, in `block` and the
 * blocks nested in it, in place; the statements it rewrote, as they were.
 * `null` erases a statement; a list takes its place in the block, its
 * declarations the block's own.
 */
export function rewriteBlocks(
    block: IrBlock,
    rewrite: (
        statement: IrStatement,
    ) => IrStatement | readonly IrStatement[] | null | undefined,
): IrStatement[] {
    const rewrote: IrStatement[] = [];
    const statements = block.statements;
    for (let index = 0; index < statements.length;) {
        const statement = statements[index]!;
        const rewritten = rewrite(statement);
        if (rewritten !== undefined) rewrote.push(statement);
        if (rewritten === null) {
            statements.splice(index, 1);
            continue;
        }
        const current: readonly IrStatement[] =
            rewritten === undefined
                ? [statement]
                : isStatementList(rewritten)
                  ? rewritten
                  : [rewritten];
        statements.splice(index, 1, ...current);
        for (const each of current)
            for (const nested of nestedBlocks(each))
                rewrote.push(...rewriteBlocks(nested, rewrite));
        index += current.length;
    }
    return rewrote;
}

/**
 * A destructured array literal (`const [a, , b] = await Promise.all([...])`
 * once settled) a slot of which nothing reads: unpacked, each element in
 * order the initializer of the local that reads it, or a statement where
 * none does. No tuple then stores a slot nothing reads, which an operation
 * of no native result (`loadEnvironment`'s) cannot fill.
 */
function unpackDestructuredArrays(program: IrProgram): void {
    for (const fn of program.functions) {
        const reads = new Map<IrLocal, number>();
        walkFunction(fn, (expression) => {
            if (expression.kind === "local")
                reads.set(
                    expression.local,
                    (reads.get(expression.local) ?? 0) + 1,
                );
        });
        const unpack = (block: IrBlock): void => {
            const statements = block.statements;
            for (let at = 0; at < statements.length; at++) {
                const statement = statements[at]!;
                for (const nested of nestedBlocks(statement)) unpack(nested);
                if (
                    statement.kind !== "declare" ||
                    statement.local.captured ||
                    statement.local.reassigned
                )
                    continue;
                const array = statement.initializer;
                if (
                    array?.kind !== "array" ||
                    array.elements.some((element) => element.spread)
                )
                    continue;
                const slots = new Map<number, IrStatement>();
                let next = at + 1;
                for (; next < statements.length; next++) {
                    const read = statements[next]!;
                    const index =
                        read.kind === "declare"
                            ? constantSlotOf(read.initializer, statement.local)
                            : undefined;
                    if (
                        index === undefined ||
                        index >= array.elements.length ||
                        slots.has(index)
                    )
                        break;
                    slots.set(index, read);
                }
                if (
                    slots.size === array.elements.length ||
                    slots.size !== (reads.get(statement.local) ?? 0)
                )
                    continue;
                const unpacked = array.elements.map(
                    (element, index): IrStatement => {
                        const slot = slots.get(index);
                        return slot?.kind === "declare"
                            ? { ...slot, initializer: element.value }
                            : { kind: "expression", value: element.value };
                    },
                );
                statements.splice(at, next - at, ...unpacked);
                fn.locals.splice(fn.locals.indexOf(statement.local), 1);
                at += unpacked.length - 1;
            }
        };
        unpack(fn.body);
    }
}

/** The components a scene node's vector or quaternion alias is read or written by. */
const VECTOR_COMPONENTS: readonly string[] = ["x", "y", "z", "w"];

/**
 * A local that aliases an engine object's property, each read of it the
 * property read itself:
 * - `const p = mesh.position` (a scene node's transform vector, which the
 *   pin hands out live), so `p.x`, `p.x = v` and `p.set(...)` reach the
 *   engine object's vector as written in place. The node is the one the
 *   declaration reads (a local of its own where it is not a local), which
 *   nothing in the declaring block assigns, writes through or mutates, in
 *   a block that calls nothing but engine operations, engine objects'
 *   methods and intrinsics on other values.
 * - `const { rt, rst } = task.config`'s temporary, read only for those
 *   targets by the declarations right after it (the pattern's own), which
 *   emission reads off the task (`renderTaskTargetRead`); the config's
 *   other fields are not reached.
 * Any other alias stays, and refuses.
 */
function inlineEngineAliases(program: IrProgram): void {
    let nextId = freshLocalId(program);
    // A local's reads, the ones that read a component or call `set`, and
    // the ones that read a task config's target.
    const reads = new Map<IrLocal, number>();
    const componentReads = new Map<IrLocal, number>();
    const targetReads = new Map<IrLocal, number>();
    const count = (counts: Map<IrLocal, number>, local: IrLocal): void => {
        counts.set(local, (counts.get(local) ?? 0) + 1);
    };
    const aliasOf = (value: IrExpression): IrLocal | undefined => {
        const read = unview(value);
        return read.kind === "local" ? read.local : undefined;
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "local") count(reads, expression.local);
            const component =
                expression.kind === "property" &&
                VECTOR_COMPONENTS.includes(expression.name)
                    ? aliasOf(expression.object)
                    : (expression.kind === "assign" ||
                            expression.kind === "update") &&
                        expression.target.kind === "property" &&
                        VECTOR_COMPONENTS.includes(expression.target.name)
                      ? aliasOf(expression.target.object)
                      : expression.kind === "call" &&
                          expression.callee.kind === "method" &&
                          expression.callee.name === "set"
                        ? aliasOf(expression.callee.receiver)
                        : undefined;
            if (component) count(componentReads, component);
            const target =
                expression.kind === "property" &&
                (expression.name === "rt" || expression.name === "rst")
                    ? aliasOf(expression.object)
                    : undefined;
            if (target) count(targetReads, target);
        });
    // Whether the `count` statements after `at` are the declarations that
    // read `alias`'s targets, one each: a destructuring's.
    const destructured = (
        statements: readonly IrStatement[],
        at: number,
        alias: IrLocal,
        count: number,
    ): boolean =>
        count > 0 &&
        statements.slice(at + 1, at + 1 + count).every((statement) => {
            const read =
                statement.kind === "declare" && statement.initializer
                    ? unview(statement.initializer)
                    : undefined;
            return read?.kind === "property" && aliasOf(read.object) === alias;
        });
    // Whether a value is an engine object's transform vector: a method of
    // it writes the vector, which changes no object a local holds.
    const nodeVector = (value: IrExpression): boolean => {
        const read = unview(value);
        return (
            read.kind === "property" &&
            sceneNodeTransformDescriptor(read.name) !== undefined &&
            engineHandleKind(unview(read.object).type) !== undefined
        );
    };
    // Whether a program function writes only its own locals and calls only
    // intrinsics on no receiver and functions as pure (a cycle is not).
    const purity = new Map<IrFunction, boolean>();
    const pureFunction = (fn: IrFunction): boolean => {
        const known = purity.get(fn);
        if (known !== undefined) return known;
        purity.set(fn, false);
        const own = new Set([
            ...fn.locals,
            ...fn.parameters.map((parameter) => parameter.local),
        ]);
        let pure = true;
        walkFunction(fn, (expression) => {
            if (
                (expression.kind === "assign" ||
                    expression.kind === "update" ||
                    expression.kind === "delete") &&
                !(
                    expression.target.kind === "local" &&
                    own.has(expression.target.local)
                )
            )
                pure = false;
            if (
                [
                    "new",
                    "new-intrinsic",
                    "construct",
                    "await",
                    "yield",
                ].includes(expression.kind)
            )
                pure = false;
            if (expression.kind !== "call") return;
            const callee = expression.callee;
            if (
                engineCallName(expression) !== undefined ||
                !(
                    (callee.kind === "intrinsic" && !callee.receiver) ||
                    (callee.kind === "function" &&
                        pureFunction(callee.function))
                )
            )
                pure = false;
        });
        purity.set(fn, pure);
        return pure;
    };
    // Whether a block leaves `locals` and what they hold as they are; a
    // method of `alias` is the engine object's vector's own.
    const settled = (
        block: IrBlock,
        locals: ReadonlySet<IrLocal>,
        alias: IrLocal,
    ): boolean => {
        const rooted = (value: IrExpression): boolean => {
            const root = rootObject(value);
            return root.kind === "local" && locals.has(root.local);
        };
        let still = true;
        walker((expression) => {
            if (
                (expression.kind === "assign" ||
                    expression.kind === "update" ||
                    expression.kind === "delete") &&
                (expression.target.kind === "local"
                    ? locals.has(expression.target.local)
                    : expression.target.kind === "property" ||
                        expression.target.kind === "element"
                      ? rooted(expression.target.object)
                      : false)
            )
                still = false;
            if (expression.kind !== "call" || engineCallName(expression))
                return;
            const callee = expression.callee;
            if (!(
                (callee.kind === "intrinsic" &&
                    !(callee.receiver && rooted(callee.receiver))) ||
                (callee.kind === "method" &&
                    (aliasOf(callee.receiver) === alias ||
                        engineHandleKind(rootObject(callee.receiver).type) ||
                        nodeVector(callee.receiver))) ||
                (callee.kind === "function" && pureFunction(callee.function))
            ))
                still = false;
        }).block(block);
        return still;
    };
    for (const fn of program.functions) {
        const inline = (block: IrBlock): void => {
            const statements = block.statements;
            for (let at = 0; at < statements.length; at++) {
                const statement = statements[at]!;
                for (const nested of nestedBlocks(statement)) inline(nested);
                if (
                    statement.kind !== "declare" ||
                    statement.local.reassigned ||
                    statement.local.captured ||
                    !statement.initializer
                )
                    continue;
                // A view of the engine object a never reassigned local holds
                // (`scene as unknown as { _rebuildHook?: unknown }`), read only
                // for properties emission spells of that object
                // (`engineAnsweredReads`): each read of the
                // alias is the view, read through the engine. Another view
                // (one as another engine object, `node as unknown as Mesh`,
                // or one read for what the engine does not answer, a
                // material's `baseColorFactor`) stays the dynamic local the
                // run answers reads of.
                const viewed = statement.initializer;
                const held = unview(viewed);
                const heldKind =
                    held.kind === "local"
                        ? engineHandleKind(held.type)
                        : undefined;
                const viewKind = engineHandleKind(viewed.type);
                if (
                    viewed.kind === "view" &&
                    held.kind === "local" &&
                    !held.local.reassigned &&
                    heldKind !== undefined &&
                    (viewKind === undefined || viewKind === heldKind) &&
                    engineAnsweredReads(
                        fn,
                        statement.local,
                        heldKind,
                        reads.get(statement.local) ?? 0,
                    )
                ) {
                    const alias = statement.local;
                    statements.splice(at--, 1);
                    fn.locals.splice(fn.locals.indexOf(alias), 1);
                    rewriteFunction(fn, (expression) =>
                        expression.kind === "local" &&
                        expression.local === alias
                            ? viewed
                            : undefined,
                    );
                    continue;
                }
                const vector = unview(statement.initializer);
                if (vector.kind !== "property") continue;
                const alias = statement.local;
                const read = reads.get(alias) ?? 0;
                // What each read of the alias becomes, and the declaration
                // that takes the alias's place.
                let aliased: IrExpression = vector;
                let hoisted: (IrStatement & { kind: "declare" }) | undefined;
                // The task as written (`scene.defaultRenderTask!`'s non-null view).
                if (
                    vector.name === "config" &&
                    engineHandleKind(vector.object.type) === "task"
                ) {
                    if (
                        read !== (targetReads.get(alias) ?? 0) ||
                        !destructured(statements, at, alias, read)
                    )
                        continue;
                } else {
                    if (
                        !sceneNodeTransformDescriptor(vector.name) ||
                        !engineHandleKind(unview(vector.object).type)
                    )
                        continue;
                    // A node expression other than a local (`state.root.mesh`):
                    // the node read once where the declaration reads it, into
                    // a local of its own, whose vector the alias reads live.
                    const held = unview(vector.object);
                    const node: IrLocal | undefined =
                        held.kind === "local"
                            ? undefined
                            : {
                                  id: nextId++,
                                  name: "node",
                                  type: vector.object.type,
                                  declaration: vector.object.node,
                                  function: fn,
                                  captured: false,
                                  reassigned: false,
                              };
                    const local = held.kind === "local" ? held.local : node!;
                    if (
                        (local.captured && local.reassigned) ||
                        read !== (componentReads.get(alias) ?? 0) ||
                        !settled(block, new Set([local]), alias)
                    )
                        continue;
                    if (node) {
                        hoisted = {
                            kind: "declare",
                            local: node,
                            initializer: vector.object,
                        };
                        aliased = {
                            ...vector,
                            object: {
                                node: vector.object.node,
                                type: vector.object.type,
                                kind: "local",
                                local: node,
                            },
                        };
                    }
                }
                // The declaration reads only: it goes with the alias, the
                // node's own declaration in its place.
                if (hoisted) {
                    statements.splice(at, 1, hoisted);
                    fn.locals.splice(
                        fn.locals.indexOf(alias),
                        1,
                        hoisted.local,
                    );
                } else {
                    statements.splice(at--, 1);
                    fn.locals.splice(fn.locals.indexOf(alias), 1);
                }
                rewriteFunction(fn, (expression) =>
                    expression.kind === "local" && expression.local === alias
                        ? aliased
                        : undefined,
                );
            }
        };
        inline(fn.body);
    }
}

/**
 * Whether each of `count` reads of `alias` in `fn` is a read of a
 * property emission spells of an engine object of `kind`: a helper's
 * engine object (`helperHandleRead`) or data (`helperDataValue`), or a
 * native field (`fieldLocation`).
 */
function engineAnsweredReads(
    fn: IrFunction,
    alias: IrLocal,
    kind: string,
    count: number,
): boolean {
    let answered = 0;
    walkFunction(fn, (expression) => {
        if (expression.kind !== "property" || expression.optional) return;
        const object = unview(expression.object);
        if (
            object.kind === "local" &&
            object.local === alias &&
            (helperHandleRead(kind, expression.name, "owner", "engine") ??
                helperDataValue(kind, expression.name, "owner", "engine") ??
                fieldLocation(kind, expression.name, "owner", "engine"))
        )
            answered++;
    });
    return count > 0 && answered === count;
}

/** The object a chain of property and element reads starts from. */
function rootObject(value: IrExpression): IrExpression {
    let at = unview(value);
    while (at.kind === "property" || at.kind === "element")
        at = unview(at.object);
    return at;
}

/** The constant index of `value` when it is `local[index]`. */
function constantSlotOf(
    value: IrExpression | undefined,
    local: IrLocal,
): number | undefined {
    if (value?.kind !== "element") return undefined;
    const object = unview(value.object);
    const index = unview(value.index);
    return object.kind === "local" &&
        object.local === local &&
        index.kind === "constant" &&
        typeof index.value === "number" &&
        Number.isInteger(index.value) &&
        index.value >= 0
        ? index.value
        : undefined;
}

/** How many statements `rewrite` would rewrite, in `block` and the blocks nested in it. */
function countBlocks(
    block: IrBlock,
    rewrite: (statement: IrStatement) => IrStatement | null | undefined,
): number {
    let count = 0;
    for (const statement of block.statements) {
        if (rewrite(statement) !== undefined) count++;
        for (const nested of nestedBlocks(statement))
            count += countBlocks(nested, rewrite);
    }
    return count;
}

const assignedReadsOf = new WeakMap<
    IrFunction,
    ReadonlyMap<IrExpression, IrExpression>
>();

/**
 * The value a read of a local no other function reads or writes
 * (`captured`) reads, where a plain assignment or a declaration in its
 * block gave it, and no statement between them in that block writes it:
 * whatever runs between, the read reads that value.
 */
export function assignedValueRead(
    read: IrExpression & { kind: "local" },
): IrExpression | undefined {
    const { local } = read;
    if (local.captured) return undefined;
    let reads = assignedReadsOf.get(local.function);
    if (!reads) {
        const found = new Map<IrExpression, IrExpression>();
        const block = (body: IrBlock): void => {
            const facts = new Map<IrLocal, IrExpression>();
            for (const statement of body.statements) {
                const written = new Set<IrLocal>();
                const readsHere: (IrExpression & { kind: "local" })[] = [];
                walker((value) => {
                    if (
                        (value.kind === "assign" || value.kind === "update") &&
                        value.target.kind === "local"
                    )
                        written.add(value.target.local);
                    if (value.kind === "local") readsHere.push(value);
                }).block({ statements: [statement] });
                for (const each of readsHere) {
                    const fact = facts.get(each.local);
                    if (fact && !written.has(each.local)) found.set(each, fact);
                }
                for (const each of written) facts.delete(each);
                if (
                    statement.kind === "expression" &&
                    statement.value.kind === "assign" &&
                    statement.value.operator === undefined &&
                    statement.value.target.kind === "local"
                )
                    facts.set(
                        statement.value.target.local,
                        statement.value.value,
                    );
                else if (statement.kind === "declare" && statement.initializer)
                    facts.set(statement.local, statement.initializer);
                for (const nested of nestedBlocks(statement)) block(nested);
            }
        };
        block(local.function.body);
        reads = found;
        assignedReadsOf.set(local.function, reads);
    }
    return reads.get(read);
}

/** The library calls browser instrumentation makes, which run nothing of the program's. */
const INSTRUMENTATION_CALLS: ReadonlySet<string> = new Set([
    "performance.now",
    "String",
]);

/**
 * The canvas and the instrumentation around it: the canvas's place in an
 * engine operation becomes `undefined` (the PAL surface stands in), its
 * `dataset` writes are erased, and so are the canvas and the timings once
 * nothing reads them. A realm program's engine renders into the window's
 * canvas, so `createEngine` keeps it there. Returns what the adaptations
 * count of it (`browser-setup-erasure`): the canvas lookups and the
 * instrumentation writes it erased.
 */
function eraseBrowserHost(
    program: IrProgram,
    checker: ts.TypeChecker,
    realm: boolean,
    canvases: ReadonlySet<IrLocal>,
): ts.Node[] {
    if (canvases.size === 0) return [];
    // Fold `<surface-canvas>.dataset.rightHanded` from the active build's
    // coordinate-system condition (`sharedUpstreamStore().rightHanded()`).
    const rightHandedDataset = sharedUpstreamStore().rightHanded()
        ? "true"
        : undefined;
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind === "property" &&
                expression.name === "rightHanded" &&
                expression.object.kind === "property" &&
                expression.object.name === "dataset"
            ) {
                const target = unview(expression.object.object);
                if (target.kind === "local" && canvases.has(target.local))
                    return {
                        kind: "constant",
                        value: rightHandedDataset,
                        node: expression.node,
                        type: expression.type,
                    };
            }
            return undefined;
        });
    const expandoReads = globalExpandoReads(program);
    const datasetRead = readsCanvasDataset(program, canvases);
    const erased: ts.Node[] = [];
    // What the erasures dropped, whose functions no longer run.
    const dropped: IrExpression[] = [];
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind === "expression") {
                const hook =
                    realm && windowHook(statement.value, expandoReads, checker);
                if (hook) return { ...statement, value: hook };
                if (
                    isInstrumentationWrite(
                        statement.value,
                        canvases,
                        datasetRead,
                        realm,
                    ) ||
                    isUnreadGlobalExpando(
                        statement.value,
                        expandoReads,
                        checker,
                    )
                ) {
                    erased.push(statement.value.node);
                    dropped.push(statement.value);
                    return null;
                }
            }
            return undefined;
        });
    dropUnreachedFunctions(program, dropped.splice(0));
    // An engine operation's surface, wherever the operation is (a
    // statement, an initializer, an argument of a call).
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) =>
            withoutSurface(expression, canvases, checker, realm),
        );
    // The canvas, the timings and the closures, once nothing reads them (an
    // alias of the canvas's dataset erased first frees the canvas; a
    // closure only an erased expando held, `displayOffsets`, runs never);
    // a closure that captured one (for an erased write) captures it no more.
    const gone = new Set<IrLocal>();
    const accessors = unwrittenCalls(program);
    for (let erasing = true; erasing;) {
        erasing = false;
        const reads = localReads(program);
        for (const fn of program.functions)
            rewriteBlocks(fn.body, (statement) => {
                // A test of instrumentation whose branches the erasures
                // emptied (`if (globalThis.fetch === wrapped) {}`), where
                // evaluating it runs no code (a read no getter answers).
                if (
                    statement.kind === "if" &&
                    statement.then.statements.length === 0 &&
                    (statement.otherwise?.statements.length ?? 0) === 0 &&
                    isInstrumentation(statement.test) &&
                    !hasEffects(statement.test, accessors)
                ) {
                    erasing = true;
                    return null;
                }
                if (statement.kind !== "declare" || reads.has(statement.local))
                    return undefined;
                if (canvases.has(statement.local)) {
                    if (statement.initializer)
                        erased.push(statement.initializer.node);
                } else if (
                    statement.initializer === undefined ||
                    statement.local.reassigned ||
                    !(
                        isInstrumentation(statement.initializer) ||
                        unview(statement.initializer).kind === "closure"
                    )
                )
                    return undefined;
                gone.add(statement.local);
                if (statement.initializer) dropped.push(statement.initializer);
                erasing = true;
                return null;
            });
        dropUnreachedFunctions(program, dropped.splice(0));
    }
    for (const fn of program.functions) {
        const kept = fn.captures.filter((local) => !gone.has(local));
        fn.captures.splice(0, fn.captures.length, ...kept);
    }
    return erased;
}

/**
 * The canvases that are the engine's surface (`EngineFacts.surfaceCanvases`):
 * the canvas locals, never reassigned, an engine operation takes as its
 * surface (`createEngine`'s, `attachControl`'s) or that hold the engine's
 * own (`engineCanvasRead`), and the parameters, never
 * reassigned, of a function the program only calls directly, every call
 * site passing one of them (`directCalls`).
 */
function surfaceCanvasLocals(
    program: IrProgram,
    canvases: ReadonlySet<IrLocal>,
): Set<IrLocal> {
    const surfaces = new Set<IrLocal>();
    // A canvas an additional surface presents into (`createSurface`'s) is
    // its own element, not the engine's surface, whatever else takes it.
    const additional = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            const name = engineCallName(expression);
            const operation =
                name === undefined ? undefined : engineOperation(name);
            if (!operation || expression.kind !== "call") return;
            expression.arguments.forEach((argument, index) => {
                const read = unview(argument.value);
                if (
                    !argument.spread &&
                    read.kind === "local" &&
                    canvases.has(read.local) &&
                    !read.local.reassigned
                ) {
                    if (name === "createSurface") additional.add(read.local);
                    else if (operation.parameters[index]?.kind === "surface")
                        surfaces.add(read.local);
                }
            });
        });
    for (const local of additional) surfaces.delete(local);
    for (const local of engineCanvasLocals(program)) surfaces.add(local);
    return withPassedParameters(program, surfaces);
}

/**
 * The locals, never reassigned, holding the engine's own canvas
 * (`const canvas = engine.canvas`, `engineCanvasRead`) whose every read is
 * a size read (`canvasSizeAxis`): its surface, in a realm too, where the
 * page's canvases are retained UI canvases.
 */
function engineCanvasLocals(program: IrProgram): Set<IrLocal> {
    const locals = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    !statement.local.reassigned &&
                    statement.initializer &&
                    engineCanvasRead(statement.initializer)
                )
                    locals.add(statement.local);
            },
        );
    const sized = new Set<IrExpression>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            const owner =
                expression.kind === "property" &&
                canvasSizeAxis(expression.name)
                    ? unview(expression.object)
                    : undefined;
            if (owner?.kind === "local") sized.add(owner);
        });
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "local" &&
                locals.has(expression.local) &&
                !sized.has(expression)
            )
                locals.delete(expression.local);
        });
    return locals;
}

/** Whether `value` reads the engine's canvas (`engine.canvas`), its surface. */
export function engineCanvasRead(value: IrExpression): boolean {
    const read = unview(value);
    return (
        read.kind === "property" &&
        !read.optional &&
        read.name === "canvas" &&
        engineHandleKind(read.object.type) === "engine"
    );
}

/**
 * `locals` and the parameters, never reassigned, of a function the program
 * only calls directly, every call site passing one of them
 * (`directCalls`), or of a constructor every construction of its class
 * passes one, the class never read as a value; and the locals, never
 * reassigned, declared with a field of a class instance every store to
 * which stores one of them (`this.canvas = canvas`): each holds what one
 * of `locals` holds.
 */
function withPassedParameters(
    program: IrProgram,
    locals: ReadonlySet<IrLocal>,
): Set<IrLocal> {
    const held = new Set(locals);
    if (!held.size) return held;
    const isHeld = (value: IrExpression): boolean => {
        const read = unview(value);
        return read.kind === "local" && held.has(read.local);
    };
    const calls = directCalls(program);
    // A class's constructions, where it is never read as a value.
    const classes = new Map(
        program.classes.map((each) => [each.declaration as ts.Node, each]),
    );
    const instanceClass = (expression: IrExpression): IrClass | undefined => {
        const declaration =
            unview(expression).type.getSymbol()?.declarations?.[0];
        return declaration && classes.get(declaration);
    };
    const asValue = new Set<IrClass>();
    const fieldStores = new Map<string, IrExpression[]>();
    const fieldLocals: { local: IrLocal; key: string }[] = [];
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "class") asValue.add(expression.class);
                else if (expression.kind === "new") {
                    const construct = expression.class.construct;
                    if (construct)
                        calls.set(construct, [
                            ...(calls.get(construct) ?? []),
                            expression,
                        ]);
                } else if (
                    expression.kind === "assign" &&
                    expression.target.kind === "property"
                ) {
                    const owner = instanceClass(expression.target.object);
                    // A field's first, undefined value no read sees
                    // (`overwritten`) is no store.
                    if (owner && !expression.overwritten) {
                        const key = `${owner.id}:${expression.target.name}`;
                        fieldStores.set(key, [
                            ...(fieldStores.get(key) ?? []),
                            expression.operator === undefined
                                ? expression.value
                                : expression,
                        ]);
                    }
                }
            },
            (statement) => {
                const read =
                    statement.kind === "declare" &&
                    !statement.local.reassigned &&
                    statement.initializer
                        ? unview(statement.initializer)
                        : undefined;
                const owner =
                    read?.kind === "property"
                        ? instanceClass(read.object)
                        : undefined;
                if (
                    owner &&
                    read?.kind === "property" &&
                    statement.kind === "declare"
                )
                    fieldLocals.push({
                        local: statement.local,
                        key: `${owner.id}:${read.name}`,
                    });
            },
        );
    for (const each of asValue)
        if (each.construct) calls.delete(each.construct);
    for (let growing = held.size > 0; growing;) {
        growing = false;
        for (const { local, key } of fieldLocals)
            if (
                !held.has(local) &&
                (fieldStores.get(key) ?? []).length > 0 &&
                fieldStores.get(key)!.every(isHeld)
            ) {
                held.add(local);
                growing = true;
            }
        for (const [fn, list] of calls)
            fn.parameters.forEach((parameter, index) => {
                if (
                    held.has(parameter.local) ||
                    parameter.rest ||
                    parameter.initializer ||
                    parameter.local.reassigned
                )
                    return;
                const passed = list.every((call) => {
                    const argument = argumentAt(call, index);
                    return argument !== undefined && isHeld(argument);
                });
                if (passed) {
                    held.add(parameter.local);
                    growing = true;
                }
            });
    }
    return held;
}

/**
 * Drops the parameters among `locals`, each of a function the program only
 * calls directly, and the argument each call site passes them; whether any
 * went.
 */
function dropParameters(
    program: IrProgram,
    locals: ReadonlySet<IrLocal>,
): boolean {
    const dropped = new Map<IrFunction, readonly number[]>();
    for (const fn of program.functions) {
        const indices = fn.parameters.flatMap((parameter, index) =>
            locals.has(parameter.local) ? [index] : [],
        );
        if (indices.length === 0) continue;
        dropped.set(fn, indices);
        const kept = fn.parameters.filter(
            (parameter) => !locals.has(parameter.local),
        );
        fn.parameters.splice(0, fn.parameters.length, ...kept);
    }
    if (dropped.size === 0) return false;
    for (const fn of program.functions) {
        const kept = fn.captures.filter((local) => !locals.has(local));
        fn.captures.splice(0, fn.captures.length, ...kept);
    }
    // A call replaced is not entered: what it still passes is rewritten here.
    const { expression: rewrite, rewriteOf } = rewriter((expression) => {
        if (expression.kind !== "call" || expression.callee.kind !== "function")
            return undefined;
        const { callee } = expression;
        const indices = dropped.get(callee.function);
        if (!indices) return undefined;
        return {
            ...expression,
            callee: callee.receiver
                ? { ...callee, receiver: rewrite(callee.receiver) }
                : callee,
            arguments: expression.arguments
                .filter((_, index) => !indices.includes(index))
                .map((each) => ({ ...each, value: rewrite(each.value) })),
        };
    });
    for (const fn of program.functions) rewriteOf(fn);
    return true;
}

/**
 * The canvas a size read (`canvasSizeAxis`) or a method emission spells
 * over the engine (`SURFACE_CANVAS_METHODS`) reads, outside a realm
 * (`eraseSurfaceCanvases`); undefined for another expression.
 */
function surfaceCanvasUse(expression: IrExpression): IrExpression | undefined {
    return expression.kind === "property" && canvasSizeAxis(expression.name)
        ? unview(expression.object)
        : expression.kind === "call" &&
            expression.callee.kind === "intrinsic" &&
            SURFACE_CANVAS_METHODS.has(expression.callee.name) &&
            expression.callee.receiver
          ? unview(expression.callee.receiver)
          : undefined;
}

/**
 * Whether outside a realm the engine's surface canvases would be read only
 * as `eraseSurfaceCanvases` spells them, or as an engine operation's
 * argument or through their `dataset` (which the host's erasure takes):
 * where the program reads one otherwise, only a realm's document holds it.
 */
function surfaceCanvasesOutsideRealm(program: IrProgram): boolean {
    const surfaces = surfaceCanvasLocals(program, canvasLocals(program));
    const allowed = new Set<IrExpression>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            const owner = surfaceCanvasUse(expression);
            if (owner) allowed.add(owner);
            if (expression.kind === "property" && expression.name === "dataset")
                allowed.add(unview(expression.object));
            if (
                engineCallName(expression) !== undefined &&
                expression.kind === "call"
            )
                for (const argument of expression.arguments)
                    allowed.add(unview(argument.value));
        });
    let outside = true;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "local" &&
                surfaces.has(expression.local) &&
                !allowed.has(expression)
            )
                outside = false;
        });
    return outside;
}

/** What emission spells over the engine on its surface canvas outside a realm (`eraseSurfaceCanvases`). */
const SURFACE_CANVAS_METHODS: ReadonlySet<string> = new Set([
    "Element.prototype.getBoundingClientRect",
    "EventTarget.prototype.addEventListener",
    "EventTarget.prototype.removeEventListener",
]);

/**
 * The surface canvases' lookups (`surfaceCanvasLocals`), erased once the
 * host's erasure ran (`eraseBrowserHost`): what still reads one is a size
 * read (`canvasSizeAxis`), a measure of its box (`getBoundingClientRect`)
 * or a listener's target (`addEventListener`, `removeEventListener`),
 * which emission spells over the engine (its canvas
 * `DomEventTarget::canvas()`); any other use refuses. Returns the erased
 * lookups.
 */
function eraseSurfaceCanvases(
    program: IrProgram,
    surfaces: ReadonlySet<IrLocal>,
): ts.Node[] {
    if (surfaces.size === 0) return [];
    const sized = new Set<IrExpression>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            const owner = surfaceCanvasUse(expression);
            if (owner?.kind === "local" && surfaces.has(owner.local))
                sized.add(owner);
        });
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "local" &&
                surfaces.has(expression.local) &&
                !sized.has(expression)
            )
                refuse(
                    expression.node,
                    "The canvas that is the engine's surface is read here other than as an engine operation's surface, a dataset instrumentation write, its size, its measured box or a listener's target.",
                );
        });
    const erased: ts.Node[] = [];
    for (const fn of program.functions) {
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "declare" || !surfaces.has(statement.local))
                return undefined;
            if (statement.initializer) erased.push(statement.initializer.node);
            return null;
        });
        const kept = fn.captures.filter((local) => !surfaces.has(local));
        fn.captures.splice(0, fn.captures.length, ...kept);
    }
    return erased;
}

/** Whether a type is `HTMLCanvasElement` or `HTMLCanvasElement | null`. */
function isCanvasType(type: ts.Type): boolean {
    const members = (type.isUnion() ? type.types : [type]).filter(
        (each) =>
            (each.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0,
    );
    return (
        members.length === 1 && libraryName(members[0]) === "HTMLCanvasElement"
    );
}

/**
 * A read of a local never reassigned holding the canvas the document looks
 * up by id (`document.getElementById(id)` or `document.querySelector("#id")`):
 * the native window's document creates it on first use (`ui_primary_canvas`),
 * so a test of it holds.
 */
function pageCanvasRead(test: IrExpression): boolean {
    const read = unview(test);
    if (
        read.kind !== "local" ||
        read.local.reassigned ||
        !isCanvasType(read.local.type)
    )
        return false;
    const initializer = localInitializer(read.local);
    const lookup = initializer && unview(initializer);
    if (lookup?.kind !== "call" || lookup.callee.kind !== "intrinsic")
        return false;
    if (
        lookup.callee.name === "document.getElementById" ||
        lookup.callee.name === "Document.prototype.getElementById"
    )
        return true;
    if (
        (lookup.callee.name === "document.querySelector" ||
            lookup.callee.name === "Document.prototype.querySelector" ||
            (lookup.callee.name === "ParentNode.prototype.querySelector" &&
                lookup.callee.receiver !== undefined &&
                libraryName(lookup.callee.receiver.type) === "Document")) &&
        lookup.arguments.length === 1
    ) {
        const selector = generationValue(lookup.arguments[0]!.value);
        return (
            typeof selector === "string" && uiSelectorId(selector) !== undefined
        );
    }
    return false;
}

/**
 * A page element looked up by a literal id (`document.getElementById`)
 * before the function creating the engine creates it: the engine owns the
 * document its page is, so the lookup runs right after the creation, where
 * nothing between reads the local it declares (a lookup runs no code).
 */
function deferHostLookups(program: IrProgram, engine: IrLocal): void {
    const statements = engine.function.body.statements;
    const isLookup = (value: IrExpression): boolean => {
        const call = unview(value);
        return (
            call.kind === "call" &&
            call.callee.kind === "intrinsic" &&
            call.callee.name === "document.getElementById" &&
            call.arguments.length === 1 &&
            typeof generationValue(call.arguments[0]!.value) === "string"
        );
    };
    const reads = (statement: IrStatement, local: IrLocal): boolean => {
        let found = false;
        walker((expression) => {
            if (expression.kind === "local" && expression.local === local)
                found = true;
        }).block({ statements: [statement] });
        return found;
    };
    const created = (): number =>
        statements.findIndex(
            (statement) =>
                statement.kind === "declare" && statement.local === engine,
        );
    const deferrable = (
        statement: IrStatement,
        between: readonly IrStatement[],
    ): statement is IrStatement & { kind: "declare" } =>
        statement.kind === "declare" &&
        statement.initializer !== undefined &&
        !statement.local.reassigned &&
        isLookup(statement.initializer) &&
        !between.some((later) => reads(later, statement.local));
    const deferred: IrStatement[] = [];
    for (let index = created() - 1; index >= 0; index--) {
        const statement = statements[index]!;
        if (!deferrable(statement, statements.slice(index + 1, created() + 1)))
            continue;
        statements.splice(index, 1);
        deferred.unshift(statement);
    }
    // A module's lookup before its call of the function creating the
    // engine (\`const input = ...; void run();\`), where nothing before the
    // creation reads it: the same deferral, into that function.
    const creator = engine.function;
    // `run();` or `void run();`: the entry's statement calling it.
    const callsCreator = (statement: IrStatement): boolean => {
        if (statement.kind !== "expression") return false;
        let value = unview(statement.value);
        if (value.kind === "unary" && value.operator === "void")
            value = unview(value.operand);
        return (
            value.kind === "call" &&
            value.callee.kind === "function" &&
            value.callee.function === creator
        );
    };
    if (creator !== program.entry) {
        const outer = program.entry.body.statements;
        const call = outer.findIndex(callsCreator);
        for (let index = call - 1; index >= 0; index--) {
            const statement = outer[index]!;
            if (
                !deferrable(statement, [
                    ...outer.slice(index + 1, call),
                    ...statements.slice(0, created() + 1),
                ])
            )
                continue;
            // The module keeps its binding, declared without its value
            // (nothing reads it before the creation); the lookup is its
            // assignment, right after the creation.
            const { local, initializer } = statement;
            local.reassigned = true;
            outer[index] = { kind: "declare", local };
            deferred.unshift({
                kind: "expression",
                value: {
                    kind: "assign",
                    target: { kind: "local", local },
                    value: initializer!,
                    node: initializer!.node,
                    type: initializer!.type,
                },
            });
        }
        // One that stays would look up a document no engine holds yet.
        for (const statement of outer.slice(0, Math.max(call, 0)))
            if (
                statement.kind === "declare" &&
                statement.initializer &&
                isLookup(statement.initializer)
            )
                refuse(
                    statement.initializer.node,
                    "A page element looked up before the function creating the engine runs, and read before the creation, is not reached yet: no engine holds the document yet.",
                );
    }
    if (deferred.length > 0) statements.splice(created() + 1, 0, ...deferred);
}

/** Whether a binding of `type` holds a canvas: every present member of it is one (`HTMLCanvasElement | null` of a query). */
function holdsCanvas(type: ts.Type): boolean {
    const present = presentMembers(type);
    return (
        present.length > 0 &&
        present.every(
            (member) => libraryName(member.getSymbol()) === "HTMLCanvasElement",
        )
    );
}

/** The program's locals holding a canvas (`holdsCanvas`), its parameters included. */
function canvasLocals(program: IrProgram): Set<IrLocal> {
    const canvases = new Set<IrLocal>();
    for (const fn of program.functions)
        for (const local of [
            ...fn.locals,
            ...fn.parameters.map((parameter) => parameter.local),
        ])
            if (holdsCanvas(local.type)) canvases.add(local);
    return canvases;
}

/** What `reactionOrderIsUnobservable` reads of a program. */
type ReactionOrderContext = Parameters<typeof reactionOrderIsUnobservable>[0];

/**
 * What the reaction order reads of an IR program
 * (`reactionOrderIsUnobservable`): its files, their symbols and the
 * program's evaluation order (`EvaluationOrder.ofProgram`), its entry's
 * options; the IR pipeline takes no host page.
 */
export function irReactionOrderContext(
    program: ts.Program,
    checker: ts.TypeChecker,
    sourceFile: ts.SourceFile,
    options: IrEntryOptions,
): ReactionOrderContext {
    return {
        checker,
        evaluationOrder: EvaluationOrder.ofProgram(
            checker,
            new ClassHierarchy(checker, program),
            engineBodies,
        ),
        libraryGlobal: (expression) => libraryGlobal(checker, expression),
        options,
        sourceFile,
        sourceFiles: () => program.getSourceFiles(),
        symbols: new CompilerSymbols(checker),
        unwrap: unwrapExpression,
    };
}

/** What the engine stage reads of an IR program's canvases: its primary canvas context, and the checked program declaring its pinned typings. */
export interface IrPrimaryCanvasContext extends PrimaryCanvasContext {
    readonly program: ts.Program;
}

/**
 * What the engine canvas ids read of an IR program (`engineCanvasIds`):
 * its files and their symbols, and its host page.
 */
export function irPrimaryCanvasContext(
    program: ts.Program,
    checker: ts.TypeChecker,
    sourceFile: ts.SourceFile,
    hostPage?: HostPage,
): IrPrimaryCanvasContext {
    return {
        program,
        checker,
        sourceFile,
        sourceFiles: () => program.getSourceFiles(),
        symbols: new CompilerSymbols(checker),
        unwrap: unwrapExpression,
        options: hostPage ? { hostPage } : {},
    };
}

/**
 * Whether the program writes a canvas's `dataset.ready`, through a local or
 * a parameter holding a canvas (the element is read whatever binding holds
 * it).
 */
function writesCanvasReady(
    program: IrProgram,
    canvases: ReadonlySet<IrLocal>,
): boolean {
    const holders = new Set(canvases);
    for (const fn of program.functions)
        for (const { local } of fn.parameters)
            if (holdsCanvas(local.type)) holders.add(local);
    return someExpression(program, (expression) =>
        canvasDatasetWrites(expression, holders).some((property) =>
            opensCanvasReadyGate("canvas", property),
        ),
    );
}

/**
 * The `dataset` properties an expression writes on a canvas: `key` of
 * `canvas.dataset.key = value`, the fields of the object literals
 * `Object.assign(canvas.dataset, {...})` copies.
 */
function canvasDatasetWrites(
    expression: IrExpression,
    canvases: ReadonlySet<IrLocal>,
): string[] {
    if (expression.kind === "assign")
        return expression.target.kind === "property" &&
            isCanvasDataset(expression.target.object, canvases)
            ? [expression.target.name]
            : [];
    if (
        expression.kind !== "call" ||
        expression.callee.kind !== "intrinsic" ||
        expression.callee.name !== "Object.assign" ||
        expression.callee.receiver !== undefined
    )
        return [];
    const [target, ...sources] = expression.arguments;
    if (!target || target.spread || !isCanvasDataset(target.value, canvases))
        return [];
    return sources.flatMap((source) => {
        const object = unview(source.value);
        return !source.spread && object.kind === "object"
            ? object.layout.fields.map((field) => field.name)
            : [];
    });
}

/**
 * Whether the program reads a member of a canvas's dataset back: a store is a place, not a read.
 */
function readsCanvasDataset(
    program: IrProgram,
    canvases: ReadonlySet<IrLocal>,
): boolean {
    return someExpression(
        program,
        (expression) =>
            expression.kind === "property" &&
            isCanvasDataset(expression.object, canvases),
    );
}

/**
 * `canvas.dataset.key = value` or `Object.assign(canvas.dataset, {...})`:
 * erased where its values are instrumentation, and, as write-only dataset
 * instrumentation, wherever the program reads no member of a canvas's dataset back (`datasetRead`).
 * A realm's document keeps its canvas's dataset whole: the ready gate its
 * capture waits for
 * (`writesCanvasReady`) and the state a capture settles on.
 */
function isInstrumentationWrite(
    value: IrExpression,
    canvases: ReadonlySet<IrLocal>,
    datasetRead: boolean,
    realm: boolean,
): boolean {
    if (realm) return false;
    const erasable = (written: IrExpression): boolean =>
        !datasetRead || isInstrumentation(written);
    if (
        value.kind === "call" &&
        value.callee.kind === "intrinsic" &&
        value.callee.name === "Object.assign" &&
        value.callee.receiver === undefined
    ) {
        const [target, ...sources] = value.arguments;
        return (
            target !== undefined &&
            !target.spread &&
            isCanvasDataset(target.value, canvases) &&
            sources.every((source) => !source.spread && erasable(source.value))
        );
    }
    if (value.kind !== "assign" || value.operator !== undefined) return false;
    const target = value.target;
    return (
        target.kind === "property" &&
        isCanvasDataset(target.object, canvases) &&
        erasable(value.value)
    );
}

/**
 * `element.on<type> = listener` on an element held by a local never
 * reassigned, the handler stored once and never read or cleared: the
 * element's one listener for `type`, as `addEventListener` adds it.
 */
function foldEventHandlerStores(program: IrProgram): void {
    const handler = (owner: IrExpression, name: string): string | undefined => {
        const object = unview(owner);
        const symbol = object.type.getSymbol();
        return /^on[a-z]+$/.test(name) &&
            object.kind === "local" &&
            !object.local.reassigned &&
            symbol &&
            isUiElementHandleType(symbol)
            ? `${object.local.id}:${name}`
            : undefined;
    };
    const stores = new Map<string, number>();
    const reads = new Set<string>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "assign" &&
                expression.target.kind === "property"
            ) {
                const key = handler(
                    expression.target.object,
                    expression.target.name,
                );
                if (
                    key &&
                    expression.operator === undefined &&
                    unview(expression.value).kind === "closure"
                )
                    stores.set(key, (stores.get(key) ?? 0) + 1);
                else if (key) reads.add(key);
            } else if (expression.kind === "property") {
                const key = handler(expression.object, expression.name);
                if (key) reads.add(key);
            }
        });
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "assign" ||
                expression.target.kind !== "property"
            )
                return undefined;
            const key = handler(
                expression.target.object,
                expression.target.name,
            );
            if (!key || stores.get(key) !== 1 || reads.has(key))
                return undefined;
            if (unview(expression.value).kind !== "closure") return undefined;
            const constant = (value: string): IrExpression => ({
                node: expression.node,
                type: expression.type,
                kind: "constant",
                value,
            });
            return {
                node: expression.node,
                type: expression.type,
                kind: "call",
                callee: {
                    kind: "intrinsic",
                    name: "EventTarget.prototype.addEventListener",
                    receiver: expression.target.object,
                    optional: false,
                },
                arguments: [
                    {
                        value: constant(expression.target.name.slice(2)),
                        spread: false,
                    },
                    { value: expression.value, spread: false },
                ],
                optional: false,
            };
        });
}

/**
 * A pinned engine operation read as a value (`own(resource,
 * disposeComputeShader)`): a function of the program calling it with its
 * parameters, one per operation, as an arrow would, which the engine reach
 * and emission take as any program function. Its optional parameters past
 * those the operation requires are the ones a call of a value of its type
 * passes: one no call passes is the operation's absent argument. A rest
 * parameter's, or an operation the engine reach does not know, stays as
 * it is.
 */
function wrapPinnedOperationValues(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const wrappers = new Map<string, IrFunction>();
    let nextId = freshLocalId(program);
    // The most arguments a call of a function value passes, by the
    // declaration of its type's one signature; any call of another value
    // (no signature, or several) may pass every parameter.
    const passedCounts = new Map<ts.Declaration, number>();
    let anyArity = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "value"
            )
                return;
            const signatures = checker
                .getNonNullableType(expression.callee.value.type)
                .getCallSignatures();
            const declaration =
                signatures.length === 1
                    ? signatures[0]!.getDeclaration()
                    : undefined;
            if (
                !declaration ||
                expression.arguments.some((argument) => argument.spread)
            ) {
                anyArity = true;
                return;
            }
            passedCounts.set(
                declaration,
                Math.max(
                    passedCounts.get(declaration) ?? 0,
                    expression.arguments.length,
                ),
            );
        });
    const wrapper = (name: string, type: ts.Type): IrFunction | undefined => {
        const known = wrappers.get(name);
        if (known) return known;
        const signature = type.getCallSignatures()[0];
        const declaration = signature?.getDeclaration();
        const operation = name.slice(PINNED_PACKAGE.length + 1);
        const reached = engineOperation(operation);
        if (
            !signature ||
            !declaration ||
            !reached ||
            signature
                .getParameters()
                .some(
                    (parameter) =>
                        parameter.valueDeclaration &&
                        ts.isParameter(parameter.valueDeclaration) &&
                        parameter.valueDeclaration.dotDotDotToken !== undefined,
                )
        )
            return undefined;
        const fn: IrFunction = {
            id: freshFunctionId(program.functions),
            name: operation,
            declaration,
            parameters: [],
            locals: [],
            captures: [],
            body: { statements: [] },
            returnType: signature.getReturnType(),
            async: false,
            generator: false,
        };
        const parameters = signature.getParameters();
        const passed = anyArity
            ? parameters.length
            : Math.max(reached.required, passedCounts.get(declaration) ?? 0);
        for (const parameter of parameters.slice(0, passed)) {
            const at = parameter.valueDeclaration ?? declaration;
            fn.parameters.push({
                local: {
                    id: nextId++,
                    name: parameter.name,
                    type: checker.getTypeOfSymbolAtLocation(parameter, at),
                    declaration: at,
                    function: fn,
                    captured: false,
                    reassigned: false,
                },
                rest: false,
            });
        }
        fn.body.statements.push({
            kind: "return",
            value: {
                node: declaration,
                type: signature.getReturnType(),
                kind: "call",
                callee: { kind: "intrinsic", name, optional: false },
                arguments: fn.parameters.map(({ local }) => ({
                    value: {
                        node: local.declaration,
                        type: local.type,
                        kind: "local",
                        local,
                    },
                    spread: false,
                })),
                optional: false,
            },
        });
        program.functions = [...program.functions, fn];
        wrappers.set(name, fn);
        return fn;
    };
    for (const fn of [...program.functions])
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "global" ||
                !expression.name.startsWith(`${PINNED_PACKAGE}#`)
            )
                return undefined;
            const wrapped = wrapper(expression.name, expression.type);
            return wrapped
                ? {
                      node: expression.node,
                      type: expression.type,
                      kind: "closure",
                      function: wrapped,
                  }
                : undefined;
        });
}

/**
 * `Object.defineProperty(globalThis, key, descriptor)`, the global object
 * read by one of its names: a definition on the global object
 * (`GLOBAL_DEFINE_PROPERTY`) of the key and the descriptor, the global
 * object, which runs no code, never read as a value.
 */
function foldGlobalDefinitions(program: IrProgram): void {
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                expression.callee.name !== "Object.defineProperty" ||
                expression.arguments.length !== 3 ||
                expression.arguments.some((argument) => argument.spread)
            )
                return undefined;
            const target = unview(expression.arguments[0]!.value);
            if (
                target.kind !== "global" ||
                !["globalThis", "window", "self"].includes(target.name)
            )
                return undefined;
            return {
                ...expression,
                callee: { ...expression.callee, name: GLOBAL_DEFINE_PROPERTY },
                arguments: expression.arguments.slice(1),
            };
        });
}

/**
 * An identity comparison of two names of the Window (`window.parent !==
 * window`), which the native window, a top-level browsing context, always
 * answers alike (`isTopLevelWindow`): the comparison's answer, folded.
 */
function foldTopLevelWindowIdentity(program: IrProgram): void {
    const windowName = (expression: IrExpression): boolean => {
        const read = unview(expression);
        return read.kind === "global" && isTopLevelWindow(read.name);
    };
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "binary" ||
                !EQUALITY_OPERATORS.has(expression.operator) ||
                !windowName(expression.left) ||
                !windowName(expression.right)
            )
                return undefined;
            return {
                node: expression.node,
                type: expression.type,
                kind: "constant",
                value:
                    expression.operator === "===" ||
                    expression.operator === "==",
            };
        });
}

/**
 * A local declared once with the global object (`const w = window as unknown
 * as Hooks`), or a parameter each call of its function passes it
 * (`installHooks(window as unknown as Hooks)`), read only for members no
 * library declares: each read is the global object, whose name says so.
 * Whether it replaced any.
 */
function inlineGlobalAliases(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const aliases = new Map<IrLocal, IrExpression>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    !statement.local.reassigned &&
                    isGlobalObject(statement.initializer)
                )
                    aliases.set(statement.local, statement.initializer);
            },
        );
    const declarations = new Map(aliases);
    /** The global object `value` names, itself or through an alias. */
    const named = (value: IrExpression | undefined) => {
        const read = value && unview(value);
        return read?.kind === "local"
            ? aliases.get(read.local)
            : value && isGlobalObject(value)
              ? value
              : undefined;
    };
    const direct = directCalls(program);
    // The reads of an alias passed as another, a parameter.
    const passes = new Map<IrExpression, IrLocal>();
    for (let size = -1; size !== aliases.size;) {
        size = aliases.size;
        for (const [fn, calls] of direct)
            fn.parameters.forEach(({ local, rest, initializer }, index) => {
                if (rest || initializer || local.reassigned) return;
                if (aliases.has(local)) return;
                const passed = calls.map((call) => argumentAt(call, index));
                const global = named(passed[0]);
                if (!global || !passed.every(named)) return;
                aliases.set(local, global);
                for (const each of passed) passes.set(unview(each!), local);
            });
    }
    if (aliases.size === 0) return;
    const members = new Set<IrExpression>();
    const member = (object: IrExpression, name: string): void => {
        const read = unview(object);
        if (read.kind !== "local" || !aliases.has(read.local)) return;
        const property = checker.getPropertyOfType(
            checker.getNonNullableType(object.type),
            name,
        );
        if (!property || !declaredIn(property, "default-lib", "dom", "webgpu"))
            members.add(read);
    };
    const others = new Set<IrLocal>();
    const reads = new Set<IrExpression & { kind: "local" }>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "property")
                member(expression.object, expression.name);
            else if (expression.kind === "call") {
                if (expression.callee.kind === "method")
                    member(expression.callee.receiver, expression.callee.name);
            } else if (
                (expression.kind === "assign" ||
                    expression.kind === "update" ||
                    expression.kind === "delete") &&
                expression.target.kind === "property"
            )
                member(expression.target.object, expression.target.name);
            else if (
                expression.kind === "local" &&
                aliases.has(expression.local)
            )
                reads.add(expression);
        });
    // A parameter kept takes its argument, a read of the alias passed.
    for (let size = -1; size !== others.size;) {
        size = others.size;
        for (const read of reads) {
            const parameter = passes.get(read);
            if (parameter ? others.has(parameter) : !members.has(read))
                others.add(read.local);
        }
    }
    for (const local of others) aliases.delete(local);
    if (aliases.size === 0) return;
    const dropped = new Set(
        [...aliases.keys()].map((local) => declarations.get(local)),
    );
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (dropped.has(expression))
                return {
                    node: expression.node,
                    type: expression.type,
                    kind: "constant",
                    value: undefined,
                };
            const alias =
                expression.kind === "local"
                    ? aliases.get(expression.local)
                    : undefined;
            return alias && { ...alias, node: expression.node };
        });
    dropParameters(program, new Set(aliases.keys()));
}

/**
 * The members of the global object which only the program names, none a
 * measure of the Window (`isWindowMeasure`): natively nothing else defines
 * one. One it never writes
 * (`(globalThis as { __DEMO_ENGINE_KB?: number }).__DEMO_ENGINE_KB`, a value
 * a browser page injects) reads undefined. One it writes and reads
 * (`(window as Hooks).ccPerf = { track }`) is a variable of the program's
 * top level, undefined until it is written, held as any other is.
 *
 * None is where the global object is held as another type than its own, save
 * one whose every value is read only for members it names, or a member of it
 * named at run time. Nor is one stored through another object,
 * which the global object may be; nor a variable one a startup script, which
 * runs before the program, names, nor one named on another object, called on
 * the global object, removed, or read by its own store. Whether it settled
 * any.
 */
function settleGlobalExpandos(
    program: IrProgram,
    checker: ts.TypeChecker,
): boolean {
    const reads = new Map<string, IrExpression[]>();
    const written = new Set<string>();
    const excluded = new Set<string>();
    const named = new Set<IrExpression>();
    const viewed = new Set<IrExpression>();
    // What another view reads (`window as unknown as Hooks`).
    const reviewed = new Set<IrExpression>();
    let namedAtRunTime = false;
    const startup = new Set(
        program.startup.map((fn) => fn.declaration.getSourceFile()),
    );
    /** The name of the global object's member `place` is, if one. */
    const member = (
        fn: IrFunction,
        place: IrPlace | IrExpression,
    ): string | undefined => {
        if (place.kind === "element" && isGlobalObject(place.object))
            namedAtRunTime = true;
        if (place.kind !== "property") return undefined;
        if (!isGlobalObject(place.object)) {
            excluded.add(place.name);
            return undefined;
        }
        named.add(unview(place.object));
        if (isWindowMeasure(checker, place.name)) return undefined;
        if (startup.has(fn.declaration.getSourceFile()))
            excluded.add(place.name);
        return place.name;
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "view" && isGlobalObject(expression)) {
                viewed.add(expression);
                reviewed.add(expression.value);
            } else if (
                expression.kind === "assign" ||
                expression.kind === "update" ||
                expression.kind === "delete"
            ) {
                const { target } = expression;
                const name = member(fn, target);
                if (target.kind === "property") written.add(target.name);
                // Its target is read as well, with no expression of its own.
                if (
                    name !== undefined &&
                    (expression.kind !== "assign" || expression.operator)
                )
                    excluded.add(name);
            } else if (
                expression.kind === "property" ||
                expression.kind === "element"
            ) {
                const name = member(fn, expression);
                if (name === undefined) return;
                const known = reads.get(name);
                if (known) known.push(expression);
                else reads.set(name, [expression]);
            } else if (expression.kind === "binary") {
                if (
                    expression.operator === "in" &&
                    isGlobalObject(expression.right)
                )
                    namedAtRunTime = true;
            } else if (expression.kind === "call") {
                const { callee } = expression;
                if (callee.kind === "method") excluded.add(callee.name);
                if (
                    "receiver" in callee &&
                    callee.receiver &&
                    isGlobalObject(callee.receiver)
                )
                    named.add(unview(callee.receiver));
                // `Object.keys(window)` and the like name every member.
                if (
                    callee.kind === "intrinsic" &&
                    /^(Object|Reflect|JSON)\./.test(callee.name) &&
                    expression.arguments.some(({ value }) =>
                        isGlobalObject(value),
                    )
                )
                    namedAtRunTime = true;
            }
        });
    if (namedAtRunTime || reads.size === 0) return false;
    // The types a place holds the global object as; an index signature's
    // names members at run time.
    const held = new Set<ts.Type>();
    for (const view of viewed) {
        if (named.has(unview(view)) || reviewed.has(view)) continue;
        if (
            !(view.type.flags & ts.TypeFlags.Object) ||
            checker.getIndexInfosOfType(view.type).length > 0
        )
            return false;
        held.add(view.type);
    }
    if (held.size > 0) {
        const values = new Set<IrExpression>();
        const owners = new Set<IrExpression>();
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                if (held.has(expression.type) && !isGlobalObject(expression))
                    values.add(expression);
                const place =
                    expression.kind === "assign" ||
                    expression.kind === "update" ||
                    expression.kind === "delete"
                        ? expression.target
                        : expression;
                if (place.kind === "property") owners.add(place.object);
            });
        if ([...values].some((value) => !owners.has(value))) return false;
    }
    const variables = new Map<string, IrLocal>();
    let id = freshLocalId(program);
    for (const [name, [first, ...others]] of reads) {
        if (!written.has(name) || excluded.has(name)) continue;
        // One type every read has and undefined fits, else any value.
        const typed =
            others.every((other) => other.type === first!.type) &&
            checker.isTypeAssignableTo(checker.getUndefinedType(), first!.type);
        variables.set(name, {
            id: id++,
            name,
            type: typed ? first!.type : checker.getUnknownType(),
            declaration: first!.node,
            function: program.entry,
            captured: false,
            reassigned: true,
        });
    }
    let folded = false;
    for (const fn of program.functions) {
        const variable = (
            place: IrPlace | IrExpression,
        ): IrLocal | undefined => {
            const local =
                place.kind === "property" && isGlobalObject(place.object)
                    ? variables.get(place.name)
                    : undefined;
            if (local && fn !== program.entry) {
                local.captured = true;
                if (!fn.captures.includes(local)) fn.captures.push(local);
            }
            return local;
        };
        const replace = (
            expression: IrExpression,
        ): IrExpression | undefined => {
            const { node, type } = expression;
            const assigned = expression.kind === "assign";
            const local = variable(assigned ? expression.target : expression);
            if (local)
                return assigned
                    ? {
                          ...expression,
                          target: { kind: "local", local },
                          value: rewriter(replace).expression(expression.value),
                      }
                    : { node, type, kind: "local", local };
            if (
                expression.kind !== "property" ||
                !isGlobalObject(expression.object) ||
                written.has(expression.name) ||
                isWindowMeasure(checker, expression.name)
            )
                return undefined;
            folded = true;
            return { node, type, kind: "constant", value: undefined };
        };
        rewriteFunction(fn, replace);
    }
    program.entry.locals.push(...variables.values());
    program.entry.body.statements.unshift(
        ...[...variables.values()].map((local): IrStatement => ({
            kind: "declare",
            local,
        })),
    );
    return folded || variables.size > 0;
}

/** The names of the global object's members the program reads (the frontend lowers only expandos). */
function globalExpandoReads(program: IrProgram): Set<string> {
    const reads = new Set<string>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "property" &&
                isGlobalObject(expression.object)
            )
                reads.add(expression.name);
        });
    return reads;
}

/**
 * `(globalThis as T).__dispose = () => ...` in an application realm: a
 * function the browser exposes to its test harness, which nothing in the
 * program reads back: the Window's hook of that name (`WINDOW_HOOK` of the
 * name and the function), which the native harness calls by name.
 */
function windowHook(
    value: IrExpression,
    reads: ReadonlySet<string>,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    if (
        !isUnreadGlobalExpando(value, reads, checker) ||
        value.kind !== "assign" ||
        value.target.kind !== "property" ||
        unview(value.value).kind !== "closure"
    )
        return undefined;
    return {
        node: value.node,
        type: value.type,
        kind: "call",
        callee: { kind: "intrinsic", name: WINDOW_HOOK, optional: false },
        arguments: [
            {
                value: {
                    node: value.node,
                    type: checker.getStringType(),
                    kind: "constant",
                    value: value.target.name,
                },
                spread: false,
            },
            { value: value.value, spread: false },
        ],
        optional: false,
    };
}

/**
 * `(window as any).__scene = scene`: a handle the browser exposes to its
 * test harness, which nothing in the program reads back, or a host property
 * browser loading instrumentation replaces (`fetch`): erased. Another
 * property of the host's own is none (`isHostProperty`).
 */
function isUnreadGlobalExpando(
    value: IrExpression,
    reads: ReadonlySet<string>,
    checker: ts.TypeChecker,
): boolean {
    return (
        value.kind === "assign" &&
        value.operator === undefined &&
        value.target.kind === "property" &&
        isGlobalObject(value.target.object) &&
        !reads.has(value.target.name) &&
        (isInstrumentationHostGlobal(value.target.name) ||
            !isHostProperty(checker, value.target.name))
    );
}

/**
 * `(mesh as Mesh & { layerMask?: number }).layerMask = 1`: an own property
 * stored on an engine object that its pinned type does not declare, which
 * only a type of the program declares, under a name no read of the program
 * names, its value running no code. Neither the pin nor the program reads
 * it: the store is erased. A program reading
 * an engine object's member under a key generation does not know keeps it.
 */
function eraseUnreadHandleExpandos(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const stores = new Set<IrPlace | IrExpression>();
    const reads = new Set<string>();
    let keyedHandleRead = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "assign") stores.add(expression.target);
        });
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (stores.has(expression)) return;
            if (expression.kind === "property") reads.add(expression.name);
            else if (expression.kind === "element") {
                const key = generationValue(expression.index);
                if (typeof key === "string") reads.add(key);
                else if (engineHandleKind(unview(expression.object).type))
                    keyedHandleRead = true;
            }
        });
    if (keyedHandleRead) return;
    const accessors = unwrittenCalls(program);
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "expression") return undefined;
            const store = statement.value;
            if (
                store.kind !== "assign" ||
                store.operator !== undefined ||
                store.target.kind !== "property" ||
                reads.has(store.target.name) ||
                hasEffects(store.value, accessors)
            )
                return undefined;
            const owner = unview(store.target.object);
            const viewed = checker.getPropertyOfType(
                store.target.object.type,
                store.target.name,
            );
            return owner.kind === "local" &&
                engineHandleKind(owner.type) !== undefined &&
                !checker.getPropertyOfType(owner.type, store.target.name) &&
                viewed &&
                !declaredIn(viewed, "babylon")
                ? null
                : undefined;
        });
}

/** `canvas.dataset` of a canvas the PAL surface stands in for. */
function isCanvasDataset(
    expression: IrExpression,
    canvases: ReadonlySet<IrLocal>,
): boolean {
    const dataset = unview(expression);
    // Through a local never reassigned that holds it (`const data = canvas.dataset`).
    if (dataset.kind === "local") {
        const initializer = localInitializer(dataset.local);
        return (
            initializer !== undefined && isCanvasDataset(initializer, canvases)
        );
    }
    if (dataset.kind !== "property" || dataset.name !== "dataset") return false;
    const owner = unview(dataset.object);
    return owner.kind === "local" && canvases.has(owner.local);
}

/** Whether an expression only reads values and runs instrumentation calls: erasing it changes nothing else. */
function isInstrumentation(expression: IrExpression): boolean {
    let pure = true;
    walker((part) => {
        switch (part.kind) {
            case "call":
                if (
                    part.callee.kind !== "intrinsic" ||
                    part.callee.receiver !== undefined ||
                    !INSTRUMENTATION_CALLS.has(part.callee.name)
                )
                    pure = false;
                return;
            case "constant":
            case "local":
            case "property":
            case "element":
            case "binary":
            case "unary":
            case "template":
            case "view":
            case "object":
                return;
            // The global object, or a host property browser loading
            // instrumentation replaces (`fetch`).
            case "global":
                if (
                    !GLOBAL_OBJECT_NAMES.has(part.name) &&
                    !isInstrumentationHostGlobal(part.name)
                )
                    pure = false;
                return;
            default:
                pure = false;
        }
    }).expression(expression);
    return pure;
}

/** An engine operation whose canvas argument becomes `undefined`; undefined when `value` is none. */
function withoutSurface(
    value: IrExpression,
    canvases: ReadonlySet<IrLocal>,
    checker: ts.TypeChecker,
    realm: boolean,
): IrExpression | undefined {
    const call = unview(value);
    const name = engineCallName(call);
    const operation = name === undefined ? undefined : engineOperation(name);
    if (!operation || call.kind !== "call") return undefined;
    if (realm && name === "createEngine") return undefined;
    let replaced = false;
    const args = call.arguments.map((argument, index) => {
        const read = unview(argument.value);
        if (
            operation.parameters[index]?.kind !== "surface" ||
            argument.spread ||
            read.kind !== "local" ||
            !canvases.has(read.local)
        )
            return argument;
        replaced = true;
        // The surface passes nothing: undefined, typed as what it is.
        return {
            spread: false,
            value: {
                node: argument.value.node,
                type: checker.getUndefinedType(),
                kind: "constant" as const,
                value: undefined,
            },
        };
    });
    if (!replaced) return undefined;
    const rebuilt: IrExpression = { ...call, arguments: args };
    return call === value
        ? rebuilt
        : { ...value, kind: "view", value: rebuilt };
}

/**
 * Declares a shader source the pin's `wgsl` tag builds from values
 * generation knows as its text: the tag runs nothing else
 * (src/shader/wgsl.ts), so the program declares the string it returns.
 */
function foldShaderSources(program: IrProgram): void {
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "declare" || !statement.initializer)
                return undefined;
            const template = unview(statement.initializer);
            if (template.kind !== "tagged-template") return undefined;
            const text = generationValue(template);
            return typeof text === "string"
                ? {
                      ...statement,
                      initializer: {
                          node: template.node,
                          type: template.type,
                          kind: "constant",
                          value: text,
                      },
                  }
                : undefined;
        });
}

/**
 * The program function a call calls: its callee's, the function a callee
 * value is (`callbackFunction`), or the one a parameter's field method
 * holds (`passedFieldFunction`).
 */
export function programCallee(call: IrExpression): IrFunction | undefined {
    return call.kind !== "call"
        ? undefined
        : call.callee.kind === "function"
          ? call.callee.function
          : call.callee.kind === "value"
            ? callbackFunction(call.callee.value)
            : call.callee.kind === "method"
              ? passedFieldFunction(call.callee.receiver, call.callee.name)
              : undefined;
}

/**
 * The program function a callback argument is: a function literal, or a
 * local declared once with one (a named function, `const tick = () => {}`)
 * or a path holds at one (`returnedValue`'s callback parameter); among
 * `program`'s functions, a field's (`fieldClosures`).
 */
export function callbackFunction(
    expression: IrExpression,
    program?: IrProgram,
    seen: Set<IrLocal> = new Set(),
): IrFunction | undefined {
    const value = unview(expression);
    if (value.kind === "closure") return value.function;
    // A parameter's field every call site passes one function in, an
    // object literal's (`passedFieldFunction`).
    const passed =
        value.kind === "property"
            ? passedFieldFunction(value.object, value.name)
            : undefined;
    if (passed) return passed;
    if (value.kind === "property" && program) {
        const functions = fieldClosures(program, value.name);
        return functions?.length === 1 ? functions[0] : undefined;
    }
    // A call of a synchronous program helper (a local's closure too) that
    // ends returning a closure, no other statement returning: the function
    // each call's closure runs (`onBeforeRender(scene, installSync(camera))`).
    const helper = programCallee(value);
    if (helper) {
        const last =
            !helper.async && !helper.generator
                ? returnedLast(helper)
                : undefined;
        const made = last && unview(last.returned);
        return made?.kind === "closure" ? made.function : undefined;
    }
    if (
        value.kind === "local" &&
        !value.local.reassigned &&
        !seen.has(value.local)
    ) {
        const passedArgs = getParameterArguments(value.local);
        if (passedArgs && passedArgs.length > 0) {
            seen.add(value.local);
            let sole: IrFunction | undefined;
            for (const argument of passedArgs) {
                const found = callbackFunction(argument, program, seen);
                if (!found || (sole && sole !== found)) {
                    sole = undefined;
                    break;
                }
                sole = found;
            }
            if (sole) return sole;
        }
    }
    const initializer =
        value.kind === "local"
            ? (literalBound(value.local) ?? localInitializer(value.local))
            : undefined;
    // A local declared with a closure, or with a helper's call making one.
    const closure = initializer && unview(initializer);
    return closure?.kind === "closure"
        ? closure.function
        : closure?.kind === "call"
          ? callbackFunction(closure, program, seen)
          : undefined;
}

/**
 * The program functions a callback argument may be: its one function
 * (`callbackFunction`), or, for a local taking each element of a
 * read-only array literal a loop iterates (`literalElements`), directly
 * or as one lane of each (a destructured `[id, handler]`), each
 * element's; for a parameter, those its call sites pass; for a field, those
 * the program stores (`fieldClosures`); undefined where one is not known.
 */
export function callbackFunctions(
    expression: IrExpression,
    program?: IrProgram,
): readonly IrFunction[] | undefined {
    const one = callbackFunction(expression, program);
    if (one) return [one];
    const value = unview(expression);
    // The closure a plain assignment before it in its block gave it.
    const assigned =
        value.kind === "local" && value.local.reassigned
            ? assignedValueRead(value)
            : undefined;
    const closure = assigned && callbackFunction(assigned, program);
    if (closure) return [closure];
    if (value.kind === "property" && program)
        return fieldClosures(program, value.name);
    if (value.kind !== "local" || value.local.reassigned) return undefined;
    // A parameter: the functions its call sites pass.
    const passed = getParameterArguments(value.local);
    if (passed) {
        const functions: IrFunction[] = [];
        for (const argument of passed) {
            const found = callbackFunction(argument, program);
            if (!found) return undefined;
            functions.push(found);
        }
        return functions;
    }
    const initializer = localInitializer(value.local);
    const lane = initializer && unview(initializer);
    const index =
        lane?.kind === "element" ? generationValue(lane.index) : undefined;
    let element = lane?.kind === "element" ? unview(lane.object) : value;
    // Through the aliases a destructuring binds (`const tmp = item`).
    while (element.kind === "local" && !loopIterables.has(element.local)) {
        const alias = localInitializer(element.local);
        const aliased = alias && unview(alias);
        if (aliased?.kind !== "local") break;
        element = aliased;
    }
    const iterable =
        element.kind === "local" && !element.local.reassigned
            ? loopIterables.get(element.local)
            : undefined;
    const elements = iterable && literalElements(iterable);
    if (!elements || (lane?.kind === "element" && typeof index !== "number"))
        return undefined;
    const functions: IrFunction[] = [];
    for (const each of elements) {
        const tuple = unview(each);
        const held =
            typeof index === "number"
                ? tuple.kind === "array"
                    ? tuple.elements[index]
                    : undefined
                : { spread: false, value: each };
        const found =
            held && !held.spread
                ? callbackFunction(held.value, program)
                : undefined;
        if (!found) return undefined;
        functions.push(found);
    }
    return functions;
}

/**
 * The function `object.name` is where `object` is a parameter nothing
 * reassigns and every call site passes it an object literal whose `name`
 * field, which no store changes, is a closure of that one function;
 * undefined otherwise.
 */
function passedFieldFunction(
    object: IrExpression,
    name: string,
): IrFunction | undefined {
    const owner = unview(object);
    return owner.kind === "local"
        ? parameterFieldFunction(owner.local, name)
        : undefined;
}

/** `passedFieldFunction` of the parameter `parameter`. */
function parameterFieldFunction(
    parameter: IrLocal,
    name: string,
): IrFunction | undefined {
    const held = (passedRecords.get(parameter) ?? []).map((argument) => {
        const field = objectField(argument, name);
        const closure = field && unview(field);
        return closure?.kind === "closure" ? closure.function : undefined;
    });
    const [first, ...rest] = held;
    return first &&
        rest.every((each) => each === first) &&
        !changesField([parameter], name)
        ? first
        : undefined;
}

/**
 * The arrow functions a parameter's field holds (`passedFieldFunction`)
 * where the function taking the parameter, which no closure captures,
 * reads it only for its fields and that field only as a function it calls
 * (`phases.register()`): those calls, the function's only ones, all direct.
 */
export function passedFieldCalledFunctions(
    program: IrProgram,
): Map<IrFunction, IrExpression[]> {
    const called = new Map<IrFunction, IrExpression[]>();
    for (const fn of program.functions)
        for (const { local, rest } of fn.parameters) {
            if (
                rest ||
                local.reassigned ||
                local.captured ||
                !passedRecords.has(local)
            )
                continue;
            const isParameter = (expression: IrExpression): boolean => {
                const read = unview(expression);
                return read.kind === "local" && read.local === local;
            };
            // The field a call calls on the parameter, and the read it
            // calls through where it calls a field's value.
            const calledField = (
                expression: IrExpression,
            ): { name: string; read?: IrExpression } | undefined => {
                if (expression.kind !== "call") return undefined;
                const callee = expression.callee;
                if (callee.kind === "method")
                    return isParameter(callee.receiver)
                        ? { name: callee.name }
                        : undefined;
                const read =
                    callee.kind === "value" ? unview(callee.value) : undefined;
                return read?.kind === "property" && isParameter(read.object)
                    ? { name: read.name, read }
                    : undefined;
            };
            const calls = new Map<string, IrExpression[]>();
            const calleeReads = new Set<IrExpression>();
            walkFunction(fn, (expression) => {
                const field = calledField(expression);
                if (!field) return;
                calls.set(field.name, [
                    ...(calls.get(field.name) ?? []),
                    expression,
                ]);
                if (field.read) calleeReads.add(field.read);
            });
            let reads = 0;
            let throughFields = 0;
            const values = new Set<string>();
            walkFunction(fn, (expression) => {
                if (expression.kind === "local" && expression.local === local)
                    reads++;
                if (
                    expression.kind === "property" &&
                    isParameter(expression.object)
                ) {
                    throughFields++;
                    if (!calleeReads.has(expression))
                        values.add(expression.name);
                } else if (
                    expression.kind === "call" &&
                    expression.callee.kind === "method" &&
                    isParameter(expression.callee.receiver)
                )
                    throughFields++;
            });
            if (reads !== throughFields) continue;
            for (const [name, sites] of calls) {
                const target = values.has(name)
                    ? undefined
                    : parameterFieldFunction(local, name);
                if (target && ts.isArrowFunction(target.declaration))
                    called.set(target, [
                        ...(called.get(target) ?? []),
                        ...sites,
                    ]);
            }
        }
    return called;
}

/** The functions a program gives the fields of its objects: its stores, and its classes' members. */
interface FieldFunctions {
    /** By the field's name, what each gives it: a closure's function or a method, undefined for another value. */
    readonly named: ReadonlyMap<string, ReadonlySet<IrFunction | undefined>>;
    /** The names stored other than by the object literal making the field. */
    readonly assigned: ReadonlySet<string>;
    /** Whether a store may give a function to a field only the run time knows. */
    readonly unnamed: boolean;
}

const fieldFunctionsCache = new WeakMap<IrProgram, FieldFunctions>();

function fieldFunctions(program: IrProgram): FieldFunctions {
    const cached = fieldFunctionsCache.get(program);
    if (cached) return cached;
    const named = new Map<string, Set<IrFunction | undefined>>();
    const assigned = new Set<string>();
    let unnamed = false;
    const give = (name: string, fn: IrFunction | undefined): void => {
        const functions = named.get(name);
        if (functions) functions.add(fn);
        else named.set(name, new Set([fn]));
    };
    /** Whether the store gives the field `name`, undefined where only the run time knows it, a value other than none. */
    const store = (
        name: string | undefined,
        value: IrExpression | undefined,
    ): boolean => {
        const held = value && unview(value);
        // A declaration's `undefined`, or a clearing `null`, holds no function.
        if (
            held?.kind === "constant" &&
            (held.value === undefined || held.value === null)
        )
            return false;
        if (name === undefined) {
            unnamed ||= !value || mayBeFunction(value.type);
            return false;
        }
        give(name, held?.kind === "closure" ? held.function : undefined);
        return true;
    };
    const assign = (
        name: string | undefined,
        value: IrExpression | undefined,
    ): void => {
        if (store(name, value)) assigned.add(name!);
    };
    // What a class or its instances hold under a name, whatever type reads
    // it: a method's function, and what an accessor's run gives.
    const statics = new Map<IrLocal, string>();
    for (const cls of program.classes) {
        for (const [name, method] of cls.methods) give(name, method);
        for (const name of cls.accessors.keys()) give(name, undefined);
        for (const [name, local] of cls.statics) statics.set(local, name);
        unnamed ||= cls.keyedMethods.some(
            ({ key }) => !holdsOnly(key.type, ["symbol"]),
        );
    }
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind === "assign" ||
                    expression.kind === "update"
                ) {
                    const { target } = expression;
                    const value =
                        expression.kind === "assign" &&
                        expression.operator === undefined
                            ? expression.value
                            : undefined;
                    const held =
                        target.kind === "static" || target.kind === "local"
                            ? statics.get(target.local)
                            : undefined;
                    if (held !== undefined) assign(held, value);
                    else if (target.kind === "property")
                        assign(target.name, value);
                    // An element at an index is no field.
                    else if (
                        target.kind === "element" &&
                        !holdsOnly(target.index.type, ["number"])
                    ) {
                        const key = generationValue(target.index);
                        assign(
                            typeof key === "string" ? key : undefined,
                            value,
                        );
                    }
                    return;
                }
                if (expression.kind !== "view") {
                    const literal = literalMembers(expression);
                    for (const member of literal?.members ?? [])
                        if (
                            member.kind === "field" ||
                            member.kind === "accessor"
                        )
                            store(
                                literal!.layout.fields[member.field]!.name,
                                member.kind === "field"
                                    ? member.value
                                    : undefined,
                            );
                        else if (member.kind === "keyed")
                            store(undefined, member.value);
                }
                for (const { name, value } of libraryStores(expression)
                    ?.stores ?? [])
                    assign(name, value);
            },
            (statement) => {
                const held =
                    statement.kind === "declare"
                        ? statics.get(statement.local)
                        : undefined;
                if (
                    statement.kind === "declare" &&
                    held !== undefined &&
                    statement.initializer
                )
                    store(held, statement.initializer);
            },
        );
    const functions = { named, assigned, unnamed };
    fieldFunctionsCache.set(program, functions);
    return functions;
}

/**
 * The functions a field may hold: those the stores of a field of its name, on
 * whatever object, and the classes' members of that name give it, where each
 * gives one it says (`this.onKey = (e) => {...}`); undefined otherwise. The types of the
 * objects tell no two apart: a cast, a copy or a borrowed method gives an
 * object to code naming another type.
 */
function fieldClosures(
    program: IrProgram,
    name: string,
): readonly IrFunction[] | undefined {
    const { named, assigned, unnamed } = fieldFunctions(program);
    // What an object literal alone makes, its place knows (`passedFieldFunction`).
    if (unnamed || !assigned.has(name)) return undefined;
    const functions = [...named.get(name)!];
    return functions.every((each) => each !== undefined)
        ? functions
        : undefined;
}

/**
 * The program functions passed as a node material's block loader
 * (`parseNodeMaterialFromSnippet`'s `blockLoader` option): generation
 * runs them, the engine reach consuming the option (its closed switch's
 * emitters), and no run calls them.
 */
function nodeBlockLoaderFunctions(program: IrProgram): Set<IrFunction> {
    const loaders = new Set<IrFunction>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "parseNodeMaterialFromSnippet"
            )
                return;
            const options = expression.arguments[2];
            const loader = options && objectField(options.value, "blockLoader");
            const called = loader && callbackFunction(loader);
            if (called) loaders.add(called);
        });
    return loaders;
}

/** The locals the stores in `blocks` reach through (`a.b[i].c = v`: `a`). */
export function localsStoredThrough(blocks: Iterable<IrBlock>): Set<IrLocal> {
    const stored = new Set<IrLocal>();
    const root = (value: IrExpression): void => {
        const read = unview(value);
        if (read.kind === "local") stored.add(read.local);
        else if (read.kind === "property" || read.kind === "element")
            root(read.object);
    };
    const visit = walker((value) => {
        const place =
            value.kind === "assign" ||
            value.kind === "update" ||
            value.kind === "delete"
                ? value.target
                : undefined;
        if (place?.kind === "property" || place?.kind === "element")
            root(place.object);
    });
    for (const block of blocks) visit.block(block);
    return stored;
}

/** Every local some expression of the program reads, a static member its class held as a value gives (`StaticAccess`) included. */
function localReads(program: IrProgram): Set<IrLocal> {
    const reads = new Set<IrLocal>();
    const access = new StaticAccess(program);
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            access.visit(expression);
            if (expression.kind === "local") reads.add(expression.local);
        });
    for (const local of access.given()) reads.add(local);
    return reads;
}
