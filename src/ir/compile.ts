import { programBakesVideos } from "../compiler/executed-video-function.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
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
import {
    deploymentLocation,
    packagedResponseUrl,
} from "../compiler/deployment.js";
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
    engineOptionsCpp,
    sceneRegistrationDefinition,
    type PreparedCall,
    type PreparedSpelling,
} from "../engine-operations.js";
import { emitProgram, type EngineProgram } from "./emit-cpp.js";
import {
    uiElementDelete,
    uiElementRead,
    uiElementWrite,
    type UiElementStore,
} from "./emit-dom.js";
import {
    engineEmission,
    NativeDefinitions,
    type EngineEmission,
    type EngineEmissionOptions,
} from "./emit-engine.js";
import {
    engineReach,
    type EngineReach,
    type IrEngineCreation,
    type KeyedStore,
    type StoreSpelling,
    type TaskTarget,
} from "./engine-reach.js";
import { bakeBrowserTextureCalls } from "./browser-textures.js";
import { foldThinInstanceUploads } from "./thin-instance-uploads.js";
import { bakeCanvasReadbackCalls } from "./canvas-readbacks.js";
import type { TaskTexture } from "../compiler/intrinsics/geometry-task-options.js";
import {
    engineCallName,
    engineSamples,
    engineStage,
    irPrimaryCanvasContext,
    irReactionOrderContext,
    type EngineFacts,
    type IrEntryOptions,
} from "./engine.js";
import { lowerProgram } from "./frontend.js";
import { walkFunction } from "./walk.js";
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStorage,
} from "./model.js";
import {
    collectRefusals,
    refuse,
    refusalUnit,
    refusalOrigin,
    type CollectedRefusals,
    type IrRefusal,
    type RecordedRefusal,
} from "./refusal.js";
import { analyzeStorage } from "./storage.js";

/** An entry through the IR pipeline before spelling: its program, storage, and result parts. */
export interface IrCompilation {
    readonly ir: IrProgram;
    readonly facts: EngineFacts;
    readonly storage: IrStorage;
    /** The result's parts but the C++, which `emitProgram` spells. */
    readonly parts: Omit<CompileResultParts, "render">;
    /** The program's local files (`CompileManifest.inputs`). */
    readonly inputs: string[];
    /** Its name, window, search, deployment, asset reads and host page, resolved. */
    readonly options: IrEntryOptions;
    /** In a worker application, its workers and, in a worker module, its namespace. */
    readonly workers?: WorkerCompilation;
    /** The spellings the engine reach prepared for engine operations' arguments. */
    readonly prepared: ReadonlyMap<IrExpression, PreparedSpelling>;
    /** The calls whose whole spelling the engine reach prepared. */
    readonly preparedCalls: ReadonlyMap<IrExpression, PreparedCall>;
    /** The engine objects prepared calls of rows naming no result return (`EngineReach.heldResults`). */
    readonly heldResults: ReadonlyMap<IrExpression, EngineObjectKind | "value">;
    /** The meshes constructed out of run order, by call: the runtime profile each draws through. */
    readonly runtimeMeshes: ReadonlyMap<IrExpression, number>;
    readonly storeSpellings: ReadonlyMap<IrExpression, StoreSpelling>;
    /** The render textures tasks publish, by the read (`EngineReach.taskTextures`). */
    readonly taskTextures: ReadonlyMap<IrExpression, TaskTexture>;
    /** The render targets tasks publish, by the read (`EngineReach.taskTargets`). */
    readonly taskTargets: ReadonlyMap<IrExpression, TaskTarget>;
    /** What `createEngine`'s options set of the native engine's creation. */
    readonly engineCreation: IrEngineCreation;
    /** The functions the engine reach walked as callbacks the engine calls. */
    readonly callbacks: ReadonlySet<IrFunction>;
    /** The functions only prepared arguments reach, which emission spells none of. */
    readonly absorbed: ReadonlySet<IrFunction>;
    /** The scene-node parameters of one proven node kind (`EngineReach.nodeParameterKinds`). */
    readonly nodeParameterKinds: ReadonlyMap<
        IrLocal,
        "mesh" | "transform-node"
    >;
    /** The parameters every call passes one kind of engine object (`EngineReach.passedHandleParameters`). */
    readonly passedHandleParameters: EngineReach["passedHandleParameters"];
    /** The stores by a key of several names (`EngineReach.keyedStores`). */
    readonly keyedStores: ReadonlyMap<IrExpression, readonly KeyedStore[]>;
    /** Whether a live pure-2D binding draws from the seeded JS generator (`EngineReach.jsRandomReached`). */
    readonly jsRandomReached: boolean;
    /** The post-process composites the reach recorded, whose generated factories the entry's header declares. */
    readonly postProcessCompositeCount: number;
    /** The screen-space tasks the reach recorded, whose generated factories the entry's header declares. */
    readonly screenSpaceTaskCount: number;
    /** The material functions over the tables the reach closed (`materialFunctionsCpp`), as the entry compiler projects them. */
    readonly materialFunctions: string;
    /** The host page's markup and surface binding (`EngineReach.hostUi`). */
    readonly hostUi: readonly string[];
    /** Whether the engine's surface is a canvas element of its host page. */
    readonly pageSurface: boolean;
}

/**
 * The compile options the IR pipeline takes, those `entryOptions`
 * resolves: the entry's name, its window, its asset reads and deployment
 * (asset URLs and files), its page's search, which only a construct the
 * pipeline does not lower yet reads (`location.search`, `import.meta`),
 * refusing at its site; and its host page. The deferred-capability policy
 * (`deferredCapabilities`) is taken: none of its capabilities is lowered,
 * so each refuses at its site. Any other option refuses.
 */
export const TAKEN_OPTIONS: ReadonlySet<string> = new Set([
    "fileName",
    "title",
    "width",
    "height",
    "readAssetBytes",
    "publicUrl",
    "publicDir",
    "siteUrl",
    "environment",
    "search",
    "initialSearch",
    "hostPage",
    "deferredCapabilities",
]);

/**
 * Lowers an entry through the IR pipeline up to spelling: the checked
 * program to IR, what generation knows of the browser host and the
 * engine folded in, the engine reach recorded through the entry
 * compiler's owners, storage decided for the whole program.
 */
export function lowerIrSource(
    source: string,
    options: CompileOptions = {},
): IrCompilation {
    return lowerIrProgram(irCompilerProgram(source, options), options);
}

/** {@link lowerIrSource} of a checked program; in a worker application, with its `workers`. */
function lowerIrProgram(
    compiler: CompilerProgram,
    options: CompileOptions,
    workers?: WorkerCompilation,
): IrCompilation {
    refuseUntakenOptions(compiler.sourceFile, options);
    return withRuntimeLocation((runtimeLocation) =>
        lowerIr(
            compiler,
            lowerProgram(
                compiler.program,
                compiler.checker,
                compiler.sourceFile,
                options.hostPage?.hostUi,
                compiler.startupFiles,
                pageLoaderOf(compiler, options),
            ),
            options,
            runtimeLocation,
            workers,
        ),
    );
}

/**
 * A lowering, its page's location folded at generation, or read at run
 * time where the program navigates (`RuntimeSearchParamsRequired`, which
 * the stage meeting a navigation throws): then lowered again from the
 * start, as the entry compiler compiles again.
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

/** Refuses, at the entry, the options the IR pipeline does not take (`TAKEN_OPTIONS`). */
function refuseUntakenOptions(
    entry: ts.SourceFile,
    options: CompileOptions,
): void {
    const refused = Object.entries(options)
        .filter(
            ([option, value]) =>
                value !== undefined && !TAKEN_OPTIONS.has(option),
        )
        .map(([option]) => option);
    if (refused.length > 0)
        refuse(
            entry,
            `The IR pipeline does not compile with the '${refused.join("', '")}' option yet.`,
        );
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

/** The stages after the frontend, over its IR. */
function lowerIr(
    { program, checker, sourceFile, localFiles }: CompilerProgram,
    ir: IrProgram,
    options: CompileOptions,
    runtimeLocation: boolean,
    workers?: WorkerCompilation,
): IrCompilation {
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
    // An application's thin-instance upload helper, the pin's upload.
    foldThinInstanceUploads(ir, checker);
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
    return {
        ir,
        facts,
        storage: analyzeStorage(
            ir,
            checker,
            facts.engine || facts.realm,
            programBakesVideos(checker, program),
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
        ...(workers ? { workers } : {}),
        prepared: reach.prepared,
        callbacks: reach.callbacks,
        preparedCalls: reach.preparedCalls,
        heldResults: reach.heldResults,
        runtimeMeshes: reach.runtimeMeshes,
        storeSpellings: reach.storeSpellings,
        taskTextures: reach.taskTextures,
        taskTargets: reach.taskTargets,
        engineCreation: reach.engineCreation,
        hostUi: reach.hostUi,
        pageSurface: reach.pageSurface,
        absorbed: reach.absorbed,
        nodeParameterKinds: reach.nodeParameterKinds,
        passedHandleParameters: reach.passedHandleParameters,
        keyedStores: reach.keyedStores,
        jsRandomReached: reach.jsRandomReached,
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
 * Compiles an entry through the IR pipeline: the compile result the entry
 * compiler's writers write (`main.cpp`, `manifest.json`, the generated
 * tree), its C++ spelled from the IR. An engine program runs in the entry
 * compiler's frame: the includes its reached features select, the scene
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
    // A worker application: the entry's program and each worker module's,
    // each its own realm (`compileWorkerApplication`).
    if (usesWorkers(compiler))
        return compileWorkerApplication(
            compiler,
            (frontend, workers) =>
                compileIrProgram(
                    frontend,
                    frontend === compiler
                        ? options
                        : workerModuleOptions(
                              options,
                              frontend.sourceFile.fileName,
                          ),
                    refusals,
                    workers,
                ),
            (node, message) => refuse(node, message),
        );
    return compileIrProgram(compiler, options, refusals);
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
            // The entry's first refusal, its whole file the unit: the stages go
            // on, the modules they reach counted.
            refusalUnit(
                compiler.sourceFile,
                () => refuseUntakenOptions(compiler.sourceFile, options),
                () => undefined,
            );
            reached.ir = lowerProgram(
                compiler.program,
                compiler.checker,
                compiler.sourceFile,
                options.hostPage?.hostUi,
                compiler.startupFiles,
                pageLoaderOf(compiler, options),
            );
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
    const result = projectCompileResult({
        ...lowered.parts,
        render: (features) => {
            const cpp = emitProgram(
                lowered.ir,
                lowered.storage,
                // A module's own URL as the deployment serves the package's
                // public root, where its module-relative files are.
                packagedResponseUrl(lowered.options, "/"),
                // A realm program without an engine (a page) runs in the
                // window application all the same, on its document.
                lowered.facts.engine || lowered.facts.realm
                    ? engineProgram(lowered, features)
                    : undefined,
            );
            return {
                cpp,
                files: new Map([["main.cpp", cpp]]),
                sourceUnits: [
                    { source: lowered.parts.source, path: "main.cpp" },
                ],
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
        call: (name, args, node, expression) =>
            engine(() => emission.call(name, args, node, expression)),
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
                styleSheet: styleSheetOf(options.storeSpellings.get(site)),
                auditedStyle:
                    options.storeSpellings.get(site)?.kind === "audited-style",
                lowered: loweredOf(options.storeSpellings.get(site)),
                authored: authoredOf(options.storeSpellings.get(site)),
                linkNavigation: options.location.linkNavigation,
                pageLink:
                    options.storeSpellings.get(site)?.kind === "link-href",
                imageSource: imageSourceOf(options.storeSpellings.get(site)),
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
                : written;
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
        styleAttribute: (call) => emission.styleAttribute(call),
        markupQuery: (call) => emission.markupQuery(call),
        packagedFetch: (call) => emission.packagedFetch(call),
        method: (object, method, args, node) =>
            engine(() => emission.method(object, method, args, node)),
        childPush: (node, child, site) =>
            engine(() => emission.childPush(node, child, site)),
        meshWalkFill: (container, list, site) =>
            engine(() => emission.meshWalkFill(container, list, site)),
        particleColumnWrite: (site, value) =>
            engine(() => emission.particleColumnWrite(site, value)),
    };
}

/** The statements of a created `<style>` element's sheet, where the reach recorded its text's store as one. */
function styleSheetOf(
    spelling: StoreSpelling | undefined,
): UiElementStore["styleSheet"] {
    return spelling?.kind === "style-sheet" ? spelling.statements : undefined;
}

/** An img's src store whose sources the reach packaged. */
function imageSourceOf(
    spelling: StoreSpelling | undefined,
): UiElementStore["imageSource"] {
    return spelling?.kind === "image-source" ? spelling : undefined;
}

/** The markups an `innerHTML` store of form controls may store, and their element trees. */
function authoredOf(
    spelling: StoreSpelling | undefined,
): UiElementStore["authored"] {
    return spelling?.kind === "authored-alternatives" ? spelling : undefined;
}

/** The strings a store may store and their lowerings, where the reach lowered them. */
function loweredOf(
    spelling: StoreSpelling | undefined,
): UiElementStore["lowered"] {
    return spelling?.kind === "lowered-alternatives"
        ? spelling.alternatives
        : undefined;
}

/** Whether a program calls the engine operation `name` anywhere. */
function callsEngineOperation(program: IrProgram, name: string): boolean {
    let calls = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (engineCallName(expression) === name) calls = true;
        });
    return calls;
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
        runtimeMeshProfiles: lowered.runtimeMeshes.size > 0,
    };
    const native = new NativeDefinitions();
    return {
        facts: lowered.facts,
        absorbed: lowered.absorbed,
        nodeParameterKinds: lowered.nodeParameterKinds,
        passedHandleParameters: lowered.passedHandleParameters,
        keyedStores: lowered.keyedStores,
        flatMarkup: (store) => {
            const spelling = lowered.storeSpellings.get(store);
            return spelling?.kind === "lowered-flat" ? spelling : undefined;
        },
        native,
        // A realm's document is made before its entry runs (`realmBody`).
        engineCreated: lowered.facts.realm ? [] : lowered.hostUi,
        pageSurface: lowered.pageSurface,
        ...(lowered.workers ? { workers: lowered.workers } : {}),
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
                    prepared: lowered.prepared,
                    callbacks: lowered.callbacks,
                    program: lowered.ir,
                    preparedCalls: lowered.preparedCalls,
                    heldResults: lowered.heldResults,
                    runtimeMeshes: lowered.runtimeMeshes,
                    storeSpellings: lowered.storeSpellings,
                    taskTextures: lowered.taskTextures,
                    taskTargets: lowered.taskTargets,
                    engineCreation: lowered.engineCreation,
                    pageSurface: lowered.pageSurface,
                    engineSamples: engineSamples(
                        lowered.parts.engineMsaaSamples,
                    ),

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
                return [
                    renderMainIncludes({
                        ...includes,
                        jsDataReached: false,
                        imageDecodeReached: false,
                        jsRandomReached: lowered.jsRandomReached,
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
                                      hasEngine: lowered.facts.engine,
                                  },
                              }
                            : {}),
                    }),
                    // A worker application's: its workers' entries, the
                    // messaging and cloning of program values.
                    ...(lowered.workers
                        ? [
                              lowered.workers.declarations(),
                              "#include <bblite/ir_worker.hpp>",
                          ]
                        : []),
                    meshProfileFallbackCpp(includes),
                    // The IR's engine helpers (`ir_engine.hpp`), in every
                    // engine program.
                    ...(lowered.facts.engine
                        ? ["#include <bblite/ir_engine.hpp>"]
                        : []),
                    // The environments local cubemaps copy from
                    // (`bbl::ir::held_environment`).
                    ...(features.includes("material:local-cubemap")
                        ? ["#include <bblite/ir_local_cubemap.hpp>"]
                        : []),
                    // The timing snapshot as the program's object
                    // (`bbl::ir::render_task_gpu_timings`).
                    ...(callsEngineOperation(
                        lowered.ir,
                        "getRenderTaskGpuTimings",
                    )
                        ? ["#include <bblite/ir_gpu_task_timing.hpp>"]
                        : []),
                    // Prepared VAT payloads the program builds (`bbl::ir::vat_bakes`).
                    ...(callsEngineOperation(lowered.ir, "createVatBakeResults")
                        ? ["#include <bblite/ir_vat.hpp>"]
                        : []),
                    // A native node-particle set's provider callback
                    // (`bbl::ir::f32_array_callback`).
                    ...(callsEngineOperation(
                        lowered.ir,
                        "withNodeParticleEmitterProvider",
                    )
                        ? ["#include <bblite/ir_node_particles.hpp>"]
                        : []),
                    // A compute storage texture's native creation.
                    ...(callsEngineOperation(
                        lowered.ir,
                        "createComputeStorageTexture",
                    )
                        ? ["#include <bblite/ir_compute.hpp>"]
                        : []),
                    // The frame-graph contexts the engine holds
                    // (`bbl::ir::held_frame_graph_context`).
                    ...(callsEngineOperation(
                        lowered.ir,
                        "createFrameGraphContext",
                    )
                        ? ["#include <bblite/ir_frame_graph_context.hpp>"]
                        : []),
                ].join("\n");
            },
            scene: [
                ...(lowered.facts.engine
                    ? [
                          "namespace bblscene {",
                          "",
                          registration.prototype,
                          "",
                          ...registration.lines,
                          "",
                          "}  // namespace bblscene",
                          "",
                      ]
                    : []),
                ...(lowered.materialFunctions
                    ? [lowered.materialFunctions, ""]
                    : []),
            ].join("\n"),
            ...(lowered.workers?.namespace
                ? { namespace: lowered.workers.namespace }
                : {}),
            // A realm application runs its entry as the window realm's
            // initialization, on the realm's loop; a worker module, as its
            // worker realm's.
            main: (unseeded) => {
                // A program drawing from the JS generator starts it seeded.
                const entry = lowered.jsRandomReached
                    ? `${JS_RANDOM_SEED_CPP}\n${unseeded}`
                    : unseeded;
                if (lowered.workers?.namespace)
                    return `void initialize([[maybe_unused]] bbl::pal::WorkerRealm& realm) {\n${entry}\n}\n`;
                return lowered.facts.realm
                    ? windowApplicationMainCpp({
                          body: realmBody(lowered.hostUi, entry),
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
 * A realm application's initialization, as the entry compiler's host
 * prologue: the window document's markup (`EngineReach.hostUi`: its host
 * page's, and its primary canvas under each id the program looks it up
 * by), the document brought up to date, then the entry.
 */
function realmBody(document: readonly string[], entry: string): string {
    return [
        ...document.map((line) => `        ${line}`),
        ...(document.length > 0
            ? [`        ${UPDATE_WINDOW_DOCUMENT_CPP}`]
            : []),
        entry,
    ].join("\n");
}
