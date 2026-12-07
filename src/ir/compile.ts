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
    engineOptionsCpp,
    sceneRegistrationDefinition,
} from "../engine-operations.js";
import { emitProgram, type EngineProgram } from "./emit-cpp.js";
import { uiElementDelete, uiElementRead, uiElementWrite } from "./emit-dom.js";
import {
    engineEmission,
    NativeDefinitions,
    type EngineEmission,
    type EngineEmissionOptions,
} from "./emit-engine.js";
import { engineReach, type EngineReach } from "./engine-reach.js";
import { bakeBrowserTextureCalls } from "./browser-textures.js";
import { foldThinInstanceUploads } from "./thin-instance-uploads.js";
import { bakeCanvasReadbackCalls } from "./canvas-readbacks.js";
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
import type { IrProgram, IrStorage } from "./model.js";
import {
    collectRefusals,
    refuse,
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

/**
 * Lowers an entry through the IR pipeline up to spelling: the checked
 * program to IR, what generation knows of the browser host and the
 * engine folded in, the engine reach recorded, storage decided for the
 * whole program.
 */
export function lowerIrSource(
    source: string,
    options: CompileOptions = {},
): IrCompilation {
    return lowerIrProgram(irCompilerProgram(source, options), options);
}

/** The entry's program lowered to IR by the frontend. */
function frontendProgram(
    compiler: CompilerProgram,
    options: CompileOptions,
): IrProgram {
    return lowerProgram(
        compiler.program,
        compiler.checker,
        compiler.sourceFile,
        options.hostPage?.hostUi,
        compiler.startupFiles,
        pageLoaderOf(compiler, options),
    );
}

/** {@link lowerIrSource} of a checked program; in a worker application, with its `workers`. */
function lowerIrProgram(
    compiler: CompilerProgram,
    options: CompileOptions,
    workers?: WorkerCompilation,
): IrCompilation {
    return withRuntimeLocation((runtimeLocation) =>
        lowerIr(
            compiler,
            frontendProgram(compiler, options),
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
 * start.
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
            reached.ir = frontendProgram(compiler, options);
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
        render: (features) => {
            const cpp = emitProgram(
                lowered.ir,
                lowered.storage,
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

/** The engine operations a program calls anywhere. */
function calledEngineOperations(program: IrProgram): Set<string> {
    const called = new Set<string>();
    for (const fn of program.functions)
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
        flatMarkup: (store) => {
            const spelling = lowered.reach.storeSpellings.get(store);
            return spelling?.kind === "lowered-flat" ? spelling : undefined;
        },
        native,
        // A realm's document is made before its entry runs (`realmBody`).
        engineCreated: lowered.facts.realm ? [] : lowered.reach.hostUi,
        pageSurface: lowered.reach.pageSurface,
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
                const called = calledEngineOperations(lowered.ir);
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
                    ...(called.has("getRenderTaskGpuTimings")
                        ? ["#include <bblite/ir_gpu_task_timing.hpp>"]
                        : []),
                    // Prepared VAT payloads the program builds (`bbl::ir::vat_bakes`).
                    ...(called.has("createVatBakeResults")
                        ? ["#include <bblite/ir_vat.hpp>"]
                        : []),
                    // A native node-particle set's provider callback
                    // (`bbl::ir::f32_array_callback`).
                    ...(called.has("withNodeParticleEmitterProvider")
                        ? ["#include <bblite/ir_node_particles.hpp>"]
                        : []),
                    // A compute storage texture's native creation.
                    ...(called.has("createComputeStorageTexture")
                        ? ["#include <bblite/ir_compute.hpp>"]
                        : []),
                    // The frame-graph contexts the engine holds
                    // (`bbl::ir::held_frame_graph_context`).
                    ...(called.has("createFrameGraphContext")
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
                const entry = lowered.reach.jsRandomReached
                    ? `${JS_RANDOM_SEED_CPP}\n${unseeded}`
                    : unseeded;
                if (lowered.workers?.namespace)
                    return `void initialize([[maybe_unused]] bbl::pal::WorkerRealm& realm) {\n${entry}\n}\n`;
                return lowered.facts.realm
                    ? windowApplicationMainCpp({
                          body: realmBody(lowered.reach.hostUi, entry),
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
function realmBody(document: readonly string[], entry: string): string {
    return [
        ...document.map((line) => `        ${line}`),
        ...(document.length > 0
            ? [`        ${UPDATE_WINDOW_DOCUMENT_CPP}`]
            : []),
        entry,
    ].join("\n");
}
