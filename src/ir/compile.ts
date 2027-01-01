import { programBakesVideos } from "../compiler/executed-video-function.js";
import { appendFileSync } from "node:fs";
import type ts from "typescript";
import type { CompileResultParts } from "../compiler/compile-result.js";
import { projectCompileResult } from "../compiler/compile-result.js";
import {
    JS_RANDOM_SEED_CPP,
    meshProfileFallbackCpp,
    renderMainIncludes,
    standaloneMainCpp,
    windowApplicationMainCpp,
} from "../compiler/output-projection.js";
import {
    createCompilerProgram,
    type CompilerProgram,
} from "../compiler/program.js";
import type {
    CompileOptions,
    CompileResult,
    Feature,
    PageLoaderProgram,
    WorkerCompilation,
} from "../compiler/types.js";
import {
    compileWorkerApplication,
    usesWorkers,
} from "../compiler/worker-modules.js";
import { deploymentLocation } from "../compiler/deployment.js";
import { RuntimeSearchParamsRequired } from "../compiler/search-params.js";
import {
    documentUrlCpp,
    linkNavigationInstallCpp,
    runtimeLocationHrefCpp,
    runtimeLocationSearchCpp,
} from "../compiler/window-events.js";
import { entryOptions } from "../compiler/entry-options.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    UPDATE_WINDOW_DOCUMENT_CPP,
    WINDOW_DOCUMENT_ENGINE_CPP,
} from "../compiler/ui-operations.js";
import {
    engineOperation,
    engineOptionsCpp,
    sceneRegistrationDefinition,
} from "../engine-operations.js";
import { emitProgramUnits, type EngineProgram } from "./emit-cpp.js";
import { uiElementDelete, uiElementRead, uiElementWrite } from "./emit-dom.js";
import {
    engineEmission,
    NativeDefinitions,
    type EngineEmission,
    type EngineEmissionOptions,
} from "./emit-engine.js";
import {
    installEngineReadsCpp,
    STORE_SPELLING_KIND,
} from "./engine-dispatch.js";
import { engineReach, type EngineReach } from "./engine-reach.js";
import { bakeBrowserTextureCalls } from "./browser-textures.js";
import { specializeGenerics } from "./specialize.js";
import { copyRows } from "./copied-rows.js";
import { createCallbacks } from "./direct-callbacks.js";
import { parseResponses } from "./response-documents.js";
import { loopOverEntries } from "./iterated-entries.js";
import { fillDictionaries } from "./dictionary-literals.js";
import { spellRestTuples } from "./rest-tuples.js";
import { spellPromises } from "./settled-promises.js";
import { callLiteralMembers } from "./literal-accessors.js";
import { spellLiteralProxies } from "./literal-proxies.js";
import {
    mergeDefinedProperties,
    propertyWrites,
} from "./defined-properties.js";
import { spellEmptyMarkupTests } from "./empty-markup.js";
import { refuseHostPropertyWrites } from "./host-properties.js";
import { refuseSceneListWrites } from "./scene-lists.js";
import { bakeCanvasReadbackCalls } from "./canvas-readbacks.js";
import {
    engineCallName,
    engineStage,
    irPrimaryCanvasContext,
    irReactionOrderContext,
    withLiteralWrites,
    type EngineFacts,
    type IrEntryOptions,
} from "./engine.js";
import { lowerProgram } from "./frontend.js";
import { walkFunction } from "./walk.js";
import type { IrFunction, IrProgram, IrStorage } from "./model.js";
import {
    collectRefusals,
    refuse,
    refusalOrigin,
    type CollectedRefusals,
    type IrRefusal,
    type RecordedRefusal,
} from "./refusal.js";
import { buildStorageFlow, programFlow } from "./storage-flow.js";
import { analyzeStorage } from "./storage.js";
import { validatePickInputs } from "./pick-discard.js";
import { registerSourceFiles } from "./shader-builders.js";

/** An entry through the IR pipeline before spelling: its program, storage, and result parts. */
interface IrCompilation {
    readonly ir: IrProgram;
    readonly facts: EngineFacts;
    readonly storage: IrStorage;
    /** The result's parts but the C++, which `emitProgram` spells. */
    readonly parts: Omit<CompileResultParts, "render">;
    /** The program's local files (`CompileManifest.inputs`). */
    readonly inputs: string[];
    /** Its name, window, search, deployment, asset reads and host page, resolved. */
    readonly options: IrEntryOptions;
    /** What the engine reach recorded of the program, which emission spells by. */
    readonly reach: EngineReach;
    /** In a worker application, its workers and, in a worker module, its namespace. */
    readonly workers?: WorkerCompilation;
    /** The post-process composites the reach recorded, whose generated factories the entry's header declares. */
    readonly postProcessCompositeCount: number;
    /** The screen-space tasks the reach recorded, whose generated factories the entry's header declares. */
    readonly screenSpaceTaskCount: number;
    /** The material functions over the tables the reach closed (`materialFunctionsCpp`). */
    readonly materialFunctions: string;
}

/** The entry's program lowered to IR by the frontend. */
function frontendProgram(
    compiler: CompilerProgram,
    options: CompileOptions,
    workers?: WorkerCompilation,
): IrProgram {
    return lowerProgram(
        compiler.program,
        compiler.checker,
        compiler.sourceFile,
        options.hostPage?.hostUi,
        compiler.startupFiles,
        pageLoaderOf(compiler, options),
        workers?.namespace !== undefined,
    );
}

/**
 * Lowers a checked entry through the IR pipeline up to spelling: the
 * program to IR, what generation knows of the browser host and the engine
 * folded in, the engine reach recorded, storage decided for the whole
 * program. In a worker application, with its `workers`.
 */
function lowerIrProgram(
    compiler: CompilerProgram,
    options: CompileOptions,
    workers?: WorkerCompilation,
): IrCompilation {
    return withRuntimeLocation((runtimeLocation) =>
        lowerIr(
            compiler,
            frontendProgram(compiler, options, workers),
            options,
            runtimeLocation,
            workers,
        ),
    );
}

/**
 * A lowering, its page's location folded at generation, or read at run
 * time where the program navigates to another query
 * (`RuntimeSearchParamsRequired`, which the stage meeting the navigation
 * throws): then lowered again from the start.
 */
function withRuntimeLocation<T>(lower: (runtimeLocation: boolean) => T): T {
    try {
        return lower(false);
    } catch (error) {
        if (!(error instanceof RuntimeSearchParamsRequired)) throw error;
        return lower(true);
    }
}

/** The host page's inline module script, as the program checked it. */
function pageLoaderOf(
    compiler: CompilerProgram,
    options: CompileOptions,
): PageLoaderProgram | undefined {
    const specifier = options.hostPage?.loader?.specifier;
    return compiler.loaderFile && specifier !== undefined
        ? { sourceFile: compiler.loaderFile, specifier }
        : undefined;
}

/** The checked program of an entry. */
function irCompilerProgram(
    source: string,
    options: CompileOptions,
): CompilerProgram {
    return createCompilerProgram(
        source,
        entryFileName(options),
        options.hostPage,
    );
}

function entryFileName(options: CompileOptions): string {
    return options.fileName ?? "input.ts";
}

/** Gives literals what the program reads through a proxy, a definition or a getter. */
function rewriteLiterals(ir: IrProgram, checker: ts.TypeChecker): void {
    const flow = programFlow(ir, checker);
    // A proxy written as a literal is one nothing writes: the writes stay those of before.
    const written = propertyWrites(ir, flow);
    const rewritten = [
        spellLiteralProxies(ir, checker, flow),
        mergeDefinedProperties(ir, written),
    ].includes(true);
    callLiteralMembers(
        ir,
        checker,
        rewritten ? programFlow(ir, checker) : flow,
    );
}

/** The stages after the frontend, over its IR. */
function lowerIr(
    { program, checker, sourceFile, localFiles }: CompilerProgram,
    ir: IrProgram,
    options: CompileOptions,
    runtimeLocation: boolean,
    workers?: WorkerCompilation,
): IrCompilation {
    registerSourceFiles(checker, program.getSourceFiles());
    specializeGenerics(ir, checker);
    copyRows(ir, checker);
    spellRestTuples(ir, checker);
    parseResponses(ir, checker);
    loopOverEntries(ir, checker);
    fillDictionaries(ir, checker);
    createCallbacks(ir, checker);
    rewriteLiterals(ir, checker);
    const fileName = entryFileName(options);
    const resolved: IrEntryOptions = {
        ...entryOptions(options, fileName),
        ...(options.hostPage ? { hostPage: options.hostPage } : {}),
        ...(runtimeLocation ? { runtimeLocationSearch: true } : {}),
    };
    // What bounded browser texture producers return, baked at generation.
    const bakedTextures = refusalOrigin("engine", () =>
        bakeBrowserTextureCalls(ir, checker, fileName),
    );
    // What generation knows of the browser host and the engine.
    const facts = refusalOrigin("engine", () =>
        engineStage(
            ir,
            checker,
            irPrimaryCanvasContext(
                program,
                checker,
                sourceFile,
                options.hostPage,
            ),
            (property) => deploymentLocation(resolved, property),
            irReactionOrderContext(program, checker, sourceFile, resolved),
            workers && { module: workers.namespace !== undefined },
            resolved,
        ),
    );
    // What closed producers' Canvas2D readbacks read, baked at generation,
    // their arguments what the stage folded (a module-relative URL).
    const bakedReadbacks = refusalOrigin("engine", () =>
        bakeCanvasReadbackCalls(ir, checker, resolved),
    );
    const reach = refusalOrigin("engine", () =>
        engineReach(
            ir,
            facts,
            sourceFile,
            resolved,
            checker,
            program,
            bakedTextures,
            bakedReadbacks,
        ),
    );
    refusalOrigin("browser", () => refuseHostPropertyWrites(ir, checker));
    refusalOrigin("engine", () => refuseSceneListWrites(ir));
    spellEmptyMarkupTests(ir, checker);
    spellPromises(ir, checker);
    const flow = buildStorageFlow(ir, checker);
    refusalOrigin("engine", () =>
        validatePickInputs(ir, reach.pickInputs, flow),
    );
    return {
        ir,
        facts,
        storage: analyzeStorage(
            ir,
            checker,
            facts.engine || facts.realm,
            programBakesVideos(checker, program),
            flow,
        ),
        parts: {
            features: reach.features,
            featureSites: reach.featureSites,
            records: (features) =>
                reach.sceneManifest.manifestRecords(
                    reach.adaptations(features),
                ),
            source: fileName,
            assets: [...reach.assets.values()],
            assetPayloads: reach.assetPayloads,
            ...(reach.engineMsaaSamples !== undefined
                ? { engineMsaaSamples: reach.engineMsaaSamples }
                : {}),
            // The frozen sets generation builds, which the driver bakes.
            ...(reach.sceneManifest.reachedNodeParticles.sets.length > 0
                ? { nodeParticles: reach.sceneManifest.reachedNodeParticles }
                : {}),
        },
        inputs: localFiles,
        options: resolved,
        reach,
        ...(workers ? { workers } : {}),
        postProcessCompositeCount:
            reach.sceneManifest.postProcessComposites.length,
        screenSpaceTaskCount: reach.sceneManifest.screenSpaceTasks.length,
        materialFunctions: reach.sceneManifest.materialFunctionsCpp(),
    };
}

/**
 * What a compile in collect mode refused: every refusal it recorded, the
 * one that stopped it if any, and the program they are sites of.
 */
export class IrRefusals extends Error {
    public readonly refusals: readonly RecordedRefusal[];
    /** The refusal no unit enclosed, which stopped the stages. */
    public readonly stopped: IrRefusal | undefined;

    public constructor(
        { refusals, stopped }: CollectedRefusals<CompileResult>,
        public readonly checker: ts.TypeChecker,
        /** The modules the entry runs; undefined when the frontend stopped. */
        public readonly modules: readonly ts.SourceFile[] | undefined,
    ) {
        super(
            `The IR pipeline refused ${refusals.length} construct(s)${stopped ? `, then stopped: ${stopped.message}` : ""}.`,
        );
        this.name = "IrRefusals";
        this.refusals = refusals;
        this.stopped = stopped;
    }
}

/**
 * Compiles an entry through the IR pipeline: the compile result its
 * writers write (`main.cpp`, `manifest.json`, the generated tree), its C++
 * spelled from the IR. An engine program runs in the native frame: the
 * includes its reached features select, the scene
 * registration wrapper and its `main()`, in the window its options open.
 *
 * The first refusal throws. In `collect` mode (`collectRefusals`), every
 * stage goes on past each refusal, and a program with any throws them
 * all as {@link IrRefusals}: it never yields a result.
 */
export function compileIrSource(
    source: string,
    options: CompileOptions = {},
    refusals: "throw" | "collect" = "throw",
): CompileResult {
    const compiler = irCompilerProgram(source, options);
    const compile = (
        frontend: CompilerProgram,
        own: CompileOptions,
        workers?: WorkerCompilation,
    ) =>
        withLiteralWrites(() =>
            compileIrProgram(frontend, own, refusals, workers),
        );
    // A worker application: the entry's program and each worker module's,
    // each its own realm (`compileWorkerApplication`).
    if (usesWorkers(compiler))
        return compileWorkerApplication(
            compiler,
            (frontend, workers) =>
                compile(
                    frontend,
                    frontend === compiler
                        ? options
                        : workerModuleOptions(
                              options,
                              frontend.sourceFile.fileName,
                          ),
                    workers,
                ),
            (node, message) => refuse(node, message),
        );
    return compile(compiler, options);
}

/** A worker module's options: the application's, its own file, no host page. */
function workerModuleOptions(
    options: CompileOptions,
    fileName: string,
): CompileOptions {
    const { hostPage, ...rest } = options;
    void hostPage;
    return { ...rest, fileName };
}

/** {@link compileIrSource} of one checked program, in a worker application with its `workers`. */
function compileIrProgram(
    compiler: CompilerProgram,
    options: CompileOptions,
    refusals: "throw" | "collect",
    workers?: WorkerCompilation,
): CompileResult {
    if (refusals === "throw")
        return compileLowered(lowerIrProgram(compiler, options, workers));
    const reached: { ir?: IrProgram } = {};
    const collected = withRuntimeLocation((runtimeLocation) =>
        collectRefusals(() => {
            reached.ir = frontendProgram(compiler, options, workers);
            return compileLowered(
                lowerIr(
                    compiler,
                    reached.ir,
                    options,
                    runtimeLocation,
                    workers,
                ),
            );
        }),
    );
    if (collected.value && collected.refusals.length === 0)
        return collected.value;
    throw new IrRefusals(collected, compiler.checker, reached.ir?.modules);
}

/** The compile result of a lowered entry, its C++ spelled. */
function compileLowered(lowered: IrCompilation): CompileResult {
    // Why storage holds values dynamically, appended to the file named
    // (`docs/debugging.md`).
    const report = process.env.BBLITE_STORAGE_REPORT;
    if (report)
        appendFileSync(
            report,
            [`# ${lowered.parts.source}`, ...lowered.storage.report(), ""].join(
                "\n",
            ),
        );
    const result = projectCompileResult({
        ...lowered.parts,
        ...(lowered.facts.canvasReadyGate
            ? { canvasReadyGate: true as const }
            : {}),
        render: (features) => {
            const emitted = emitProgramUnits(
                lowered.ir,
                lowered.storage,
                // A realm program without an engine (a page) runs in the
                // window application all the same, on its document.
                lowered.facts.engine || lowered.facts.realm
                    ? engineProgram(lowered, features)
                    : undefined,
                lowered.parts.source,
            );
            if (report)
                appendFileSync(
                    report,
                    emitted.undecided
                        .map((each) => `undecided\t${each}\n`)
                        .join(""),
                );
            // Each would throw where the program runs: storage alone decides.
            if (emitted.undecided.length > 0)
                refuse(
                    lowered.ir.entry.declaration,
                    `Storage did not decide what emission holds dynamically or as present (BBLITE_STORAGE_REPORT lists them): ${emitted.undecided
                        .slice(0, 5)
                        .map((each) => each.replaceAll("\t", " "))
                        .join("; ")}.`,
                );
            return {
                cpp: emitted.cpp,
                files: emitted.files,
                sourceUnits: [...emitted.sourceUnits],
            };
        },
    });
    result.manifest.inputs = lowered.inputs;
    return result;
}

/**
 * {@link engineEmission}, its refusals of `engine` origin; a retained UI
 * element's properties are the DOM's (`emit-dom.ts`).
 */
function engineOriginated(
    options: EngineEmissionOptions,
    storage: IrStorage,
): EngineEmission {
    const emission = engineEmission(options);
    const engine = <T>(run: () => T): T => refusalOrigin("engine", run);
    // A realm application's document is the window's.
    const documentEngine = options.realm
        ? WINDOW_DOCUMENT_ENGINE_CPP
        : options.engine;
    return {
        handleType: (handle) => engine(() => emission.handleType(handle)),
        call: (name, args, node, expression, factoredInit) =>
            engine(() =>
                emission.call(name, args, node, expression, factoredInit),
            ),
        factoredPostCreate: (name, args, node, expression, target) =>
            engine(() =>
                emission.factoredPostCreate(
                    name,
                    args,
                    node,
                    expression,
                    target,
                ),
            ),
        inTest: (object, key) => engine(() => emission.inTest(object, key)),
        read: (object, name, site) =>
            uiElementRead(
                object,
                name,
                documentEngine,
                options.realm,
                site.node,
                options.location.documentUrl,
            ) ?? engine(() => emission.read(object, name, site)),
        remove: (object, name) => uiElementDelete(object, name, documentEngine),
        write: (object, name, value, site, operator) => {
            const written = uiElementWrite({
                object,
                name,
                value,
                spelling: options.storeSpellings.get(site),
                linkNavigation: options.location.linkNavigation,
                documentUrl: options.location.documentUrl,
                string:
                    storage.representation(value.expression).kind === "string",
                engine: documentEngine,
                realm: options.realm,
                node: site.node,
                compound: operator !== undefined,
            });
            return written === false
                ? engine(() =>
                      emission.write(object, name, value, site, operator),
                  )
                : { cpp: written };
        },
        vectorComponentRead: (object, vector, component) =>
            engine(() =>
                emission.vectorComponentRead(object, vector, component),
            ),
        vectorComponentWrite: (
            object,
            vector,
            component,
            value,
            site,
            operator,
        ) =>
            engine(() =>
                emission.vectorComponentWrite(
                    object,
                    vector,
                    component,
                    value,
                    site,
                    operator,
                ),
            ),
        vectorSet: (object, vector, args, node) =>
            engine(() => emission.vectorSet(object, vector, args, node)),
        colorField: (object, name, kind) =>
            engine(() => emission.colorField(object, name, kind)),
        taskTexture: (object, site) =>
            engine(() => emission.taskTexture(object, site)),
        heldTexture: (value) => engine(() => emission.heldTexture(value)),
        nativeParticleStore: (site, value) =>
            engine(() => emission.nativeParticleStore(site, value)),
        wholeRead: (site, index) =>
            engine(() => emission.wholeRead(site, index)),
        valueMethod: (object, method, args, node) =>
            engine(() => emission.valueMethod(object, method, args, node)),
        partsTexture: (part, node) =>
            engine(() => emission.partsTexture(part, node)),
        renderTargetColorTexture: (target, node) =>
            engine(() => emission.renderTargetColorTexture(target, node)),
        styleAttribute: (call) => emission.styleAttribute(call),
        auditedStyle: (call) => emission.auditedStyle?.(call) === true,
        markupQuery: (call) => emission.markupQuery(call),
        authoredMarkup: (call) => emission.authoredMarkup(call),
        selectorAlternatives: (call) => emission.selectorAlternatives(call),
        packagedFetch: (call) => emission.packagedFetch(call),
        method: (object, method, args, node) =>
            engine(() => emission.method(object, method, args, node)),
        childPush: (node, child, site) =>
            engine(() => emission.childPush(node, child, site)),
        particleColumnWrite: (site, value) =>
            engine(() => emission.particleColumnWrite(site, value)),
    };
}

/** The IR runtime headers the called engine operations ask to include (`EngineOperation.irHeader`). */
function calledOperationHeaders(called: ReadonlySet<string>): string[] {
    const headers = new Set<string>();
    for (const name of called) {
        const header = engineOperation(name)?.irHeader;
        if (header) headers.add(header);
    }
    return [...headers].sort().map((header) => `#include <bblite/${header}>`);
}

/** The engine operations a program calls in functions a run reaches (not `absorbed`). */
function calledEngineOperations(
    program: IrProgram,
    absorbed: ReadonlySet<IrFunction> | undefined,
): Set<string> {
    const called = new Set<string>();
    for (const fn of program.functions)
        if (!absorbed?.has(fn))
            walkFunction(fn, (expression) => {
                const name = engineCallName(expression);
                if (name !== undefined) called.add(name);
            });
    return called;
}

/** What emission takes of an engine program: its facts, its window, the frame its features select. */
function engineProgram(
    lowered: IrCompilation,
    features: readonly Feature[],
): EngineProgram {
    const registration = sceneRegistrationDefinition();
    const window = lowered.options;
    const includes = {
        features: [...features],
        runtimeMeshProfiles: lowered.reach.runtimeMeshes.size > 0,
    };
    const native = new NativeDefinitions();
    return {
        facts: lowered.facts,
        absorbed: lowered.reach.absorbed,
        nodeParameterKinds: lowered.reach.nodeParameterKinds,
        passedHandleParameters: lowered.reach.passedHandleParameters,
        keyedStores: lowered.reach.keyedStores,
        heldResults: lowered.reach.heldResults,
        shaderViewDerivations: lowered.reach.shaderViewDerivations,
        heldViewDefinitions: lowered.reach.heldViewDefinitions,
        flatMarkup: (store) => {
            const spelling = lowered.reach.storeSpellings.get(store);
            return spelling?.kind === STORE_SPELLING_KIND.loweredFlat
                ? spelling
                : undefined;
        },
        foldedRead: (read) => {
            const spelling = lowered.reach.storeSpellings.get(read);
            return spelling?.kind === STORE_SPELLING_KIND.foldedRead
                ? spelling
                : undefined;
        },
        factoredCallKey: (call) => {
            if (lowered.reach.runtimeMeshes.has(call)) return undefined;
            return lowered.reach.preparedCalls.get(call)?.factored?.key;
        },
        hasSiteSpecificLowering: (expr) =>
            lowered.reach.preparedCalls.has(expr) ||
            lowered.reach.runtimeMeshes.has(expr) ||
            lowered.reach.storeSpellings.has(expr) ||
            lowered.reach.taskTextures.has(expr) ||
            lowered.reach.taskTargets.has(expr) ||
            lowered.reach.keyedStores.has(expr),
        native,
        // A realm's document is made before its entry runs (`realmBody`).
        engineCreated: lowered.facts.realm ? [] : lowered.reach.hostUi,
        pageSurface: lowered.reach.pageSurface,
        ...(lowered.workers ? { workers: lowered.workers } : {}),
        documentUrl: documentUrlCpp(window),
        ...(window.runtimeLocationSearch
            ? {
                  runtimeLocation: {
                      search: runtimeLocationSearchCpp(window),
                      href: runtimeLocationHrefCpp(window),
                  },
              }
            : {}),
        emission: (engineCpp) =>
            engineOriginated(
                {
                    title: stringLiteral(window.title),
                    width: window.width,
                    height: window.height,
                    engine: engineCpp,
                    location: {
                        documentUrl: documentUrlCpp(window),
                        linkNavigation: (engine) =>
                            linkNavigationInstallCpp(engine, window),
                    },
                    prepared: lowered.reach.prepared,
                    callbacks: lowered.reach.callbacks,
                    program: lowered.ir,
                    preparedCalls: lowered.reach.preparedCalls,
                    heldResults: lowered.reach.heldResults,
                    runtimeMeshes: lowered.reach.runtimeMeshes,
                    storeSpellings: lowered.reach.storeSpellings,
                    taskTextures: lowered.reach.taskTextures,
                    taskTargets: lowered.reach.taskTargets,
                    engineCreation: lowered.reach.engineCreation,
                    pageSurface: lowered.reach.pageSurface,
                    realm: lowered.facts.realm,
                    workers: lowered.workers !== undefined,
                    native,
                },
                lowered.storage,
            ),
        frame: {
            // Read once emission spelled the program: a worker
            // application's declarations name the workers it constructs.
            get head() {
                const called = calledEngineOperations(
                    lowered.ir,
                    lowered.reach.absorbed,
                );
                return [
                    renderMainIncludes({
                        ...includes,
                        jsDataReached: false,
                        imageDecodeReached: false,
                        jsRandomReached: lowered.reach.jsRandomReached,
                        throwReached: false,
                        postProcessCompositeCount:
                            lowered.postProcessCompositeCount,
                        screenSpaceTaskCount: lowered.screenSpaceTaskCount,
                        // A realm application's headers: its loop, its realm
                        // engine; a worker module's, its namespace.
                        ...(lowered.facts.realm
                            ? {
                                  workers: {
                                      namespace: lowered.workers?.namespace,
                                      declarations: "",
                                      hasEngine:
                                          lowered.facts.engineLocal !==
                                          undefined,
                                  },
                              }
                            : {}),
                    }),
                    ...(lowered.workers
                        ? [lowered.workers.declarations()]
                        : []),
                    ...(lowered.facts.messaging
                        ? ["#include <bblite/ir_worker.hpp>"]
                        : []),
                    meshProfileFallbackCpp(includes),
                    // The IR's engine helpers (`ir_engine.hpp`), in every
                    // engine or window-realm program (`realmBody` installs engine reads).
                    ...(lowered.facts.engine || lowered.facts.realm
                        ? ["#include <bblite/ir_engine.hpp>"]
                        : []),
                    // Each called engine operation's own IR runtime header.
                    ...calledOperationHeaders(called),
                ].join("\n");
            },
            scene:
                lowered.facts.engine &&
                lowered.facts.engineLocal &&
                !lowered.workers?.namespace
                    ? [
                          "namespace bblscene {",
                          "",
                          registration.prototype,
                          "",
                          ...registration.lines,
                          "",
                          "}  // namespace bblscene",
                          "",
                      ].join("\n")
                    : "",
            ...(lowered.facts.engine && lowered.facts.engineLocal
                ? { sceneRegistrationPrototype: registration.prototype }
                : {}),
            ...(lowered.materialFunctions
                ? { materialFunctions: lowered.materialFunctions }
                : {}),
            ...(lowered.workers?.namespace
                ? { namespace: lowered.workers.namespace }
                : {}),
            // A realm application runs its entry as the window realm's
            // initialization, on the realm's loop; a worker module, as its
            // worker realm's.
            main: (unseeded) => {
                // A program drawing from the JS generator starts it seeded.
                const entry = lowered.reach.jsRandomReached
                    ? `${JS_RANDOM_SEED_CPP}\n${unseeded}`
                    : unseeded;
                if (lowered.workers?.namespace)
                    return `void initialize([[maybe_unused]] bbl::pal::WorkerRealm& realm) {\n${entry}\n}\n`;
                return lowered.facts.realm
                    ? windowApplicationMainCpp({
                          body: realmBody(
                              lowered.reach.hostUi,
                              entry,
                              lowered.facts.engineLocal !== undefined,
                              documentUrlCpp(window),
                          ),
                          waitForCanvasReady: lowered.facts.canvasReadyGate,
                          windowOptions: engineOptionsCpp(
                              stringLiteral(window.title),
                              window.width,
                              window.height,
                          ),
                      })
                    : features.includes("physics:viewer")
                      ? `${physicsDebugExtractionCpp(entry)}${standaloneMainCpp({ body: entry, extraction: true })}`
                      : standaloneMainCpp({ body: entry });
            },
        },
    };
}

/**
 * A physics viewer program's construction-input extraction
 * (`--physics-constructor-inputs`): its entry run in the extraction scope
 * until it starts its engine (`ConstructionComplete`), each shape a body
 * shows collected for generation to materialize.
 */
function physicsDebugExtractionCpp(entry: string): string {
    return `
#include <bblite/pal_physics_debug.hpp>
#include <string_view>

static void extract_physics_constructor_inputs(const char* output_path) {
    bbl::pal::PhysicsDebugExtractionScope extraction;
    try {
${entry}
    } catch (const bbl::pal::ConstructionComplete&) {
    }
    extraction.write(output_path);
}
`;
}

/**
 * A realm application's initialization: the window document's markup (`EngineReach.hostUi`: its host
 * page's, and its primary canvas under each id the program looks it up
 * by), the document brought up to date, then the entry.
 */
function realmBody(
    document: readonly string[],
    entry: string,
    hasEngine: boolean,
    documentUrl: string,
): string {
    return [
        // The renderer feature belongs to the whole binary, including worker modules.
        ...(hasEngine ? ["        realm.loop().await_engine_clock();"] : []),
        `        static_cast<void>(${installEngineReadsCpp("bbl::pal::window_document_engine()", documentUrl)});`,
        ...document.map((line) => `        ${line}`),
        ...(document.length > 0
            ? [`        ${UPDATE_WINDOW_DOCUMENT_CPP}`]
            : []),
        entry,
    ].join("\n");
}
