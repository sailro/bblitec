#!/usr/bin/env node

// First, so the modules evaluated after it are compiled through the cache.
import "./tooling/compile-cache.js";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { assertPackageChild, packageFiles } from "./package-output.js";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {
    basename,
    dirname,
    isAbsolute,
    join,
    parse,
    relative,
    resolve,
} from "node:path";
import {
    MEMORY_FLAGS,
    PARITY_FLAGS,
    PARITY_MODES,
    type ParityArguments,
    memoryArgumentsFrom,
    parityArgumentsFrom,
    runParityBackends,
    runMemoryReport,
    runStabilityReport,
} from "./parity-scene.js";
import {
    AD_HOC_SOURCE_FLAGS,
    adHocSceneOptionsFrom,
    type CommandMode,
    flagNumber,
    type FlagSpec,
    hasHelpFlag,
    MEASURE_FLAGS,
    modeFlags,
    type ParsedFlags,
    parseFlags,
    parseRgbTriple,
    runMain,
    selectMode,
    usageFromSpec,
} from "./tooling/flags.js";
import {
    artifactDirectory,
    measuredBackends,
    optionalBackend,
} from "./tooling/artifacts.js";
import { readCheckSpec } from "./tooling/check-spec.js";
import { runCheck } from "./tooling/check-run.js";
import { runObserve } from "./tooling/observe-run.js";
import {
    contentFingerprint,
    hashEntries,
    toolIdentity,
} from "./tooling/records.js";
import {
    compiledSceneLibraries,
    compiledSceneReaches,
    formatAdaptations,
    formatFeatureActivation,
    formatProvenance,
    formatSceneStatus,
    readAdaptations,
    readFeatureActivation,
    readProvenance,
    readSceneStatus,
} from "./tooling/generated-readers.js";
import {
    enableGpuDebug,
    measuredBuildDirectory,
    resolveNativeExecutable,
    runMeasured,
    withEnvironment,
} from "./tooling/native-run.js";
import { formatPngMeasurement, measurePng } from "./tooling/png-measure.js";
import {
    computeBuildStamp,
    deployedPayloads,
    expectedPayload,
    invalidateStaleDeployment,
    generatorWouldReconfigure,
    incompatibleCacheEntries,
    payloadOrphans,
    readCacheConfiguration,
    sameCachePath,
} from "./build-stamp.js";
import {
    generationIsCurrent,
    historicalGenerationCostMs,
    recordGeneration,
    refreshBuildStamp,
} from "./generation-stamp.js";
import {
    attributionScene,
    copyAttributionReferences,
} from "./attribution-scene.js";
// The geometry diagnostics and the API survey load on use: their chains pull
// playwright-core, typescript and the pinned modules, which every other
// command, each parity child of a matrix run included, would pay at startup.
import {
    applicationScenes,
    configureAdHocScenes,
    isRegisteredScene,
    resolveScene,
    sceneIdDiagnostics,
    scenes,
    type SceneDefinition,
} from "./scene-registry.js";
import { twinTree } from "./scene-trees.js";
import {
    buildSetup,
    requireDevelopmentPreflight,
    runDevelopmentSetup,
    runDoctor,
    shaderTarget,
} from "./development-setup.js";
import { runClean } from "./scene-clean.js";
import {
    CAPTURE_MODES,
    DIFF_MODES,
    runCapture,
    runDiagnose,
    runDiff,
    runProbe,
} from "./scene-diagnosis.js";
import { holdDistLock } from "./dist-lock.js";
import { runNeutralityReport } from "./scene-neutrality.js";
import { emissionReport } from "./emission-report.js";
import {
    claimBuildTrees,
    compileCommands,
    precompiledHeaderTargets,
    SyntaxCheck,
} from "./cpp-syntax.js";
import { verifyStatus } from "./verify-status.js";
import {
    canonicalCompiledBackend,
    canonicalDevelopmentCompiler,
    canonicalOfflineShaderTarget,
    compiledBuildDirectory,
} from "./build-options.js";
import { compilerDistSource } from "./repository-root.js";
import { installVcpkgManifest } from "./vcpkg-install.js";
import { compilerProcessBudget, runConcurrently } from "./run-concurrently.js";
import {
    buildConditionsEnvironment,
    COMPILER_NODE_FLAGS,
} from "./compiler-node-flags.js";
import { pinnedLabPublicUrl } from "./pinned-lab-public.js";
import {
    historicalBuildCostMs,
    orderByHistoricalCost,
} from "./build-scheduling.js";
import {
    materializePhysicsDebugCatalog,
    physicsDebugCatalogPath,
    renderPhysicsDebugCatalog,
} from "./physics-debug-catalog.js";

/**
 * `run` for work that shares the machine with other work.
 *
 * With `capture` the child's output is collected instead of inherited, so
 * concurrent builds do not interleave line by line; the caller prints
 * each block whole. Without it the behaviour matches `run`.
 */
function runAsync(
    command: string,
    arguments_: string[],
    environment: NodeJS.ProcessEnv,
    capture: string[] | undefined,
): Promise<void> {
    return new Promise((resolve_, reject) => {
        const child = spawn(command, arguments_, {
            stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
            env: environment,
            windowsHide: true,
        });
        child.stdout?.on("data", (chunk: Buffer) =>
            capture?.push(chunk.toString()),
        );
        child.stderr?.on("data", (chunk: Buffer) =>
            capture?.push(chunk.toString()),
        );
        child.on("error", (error) => {
            reject(error);
        });
        child.on("close", (status) => {
            if (status === 0) {
                resolve_();
                return;
            }
            reject(new Error(`${command} exited with status ${status}.`));
        });
    });
}

/** Runs a child through its caller's buffer (`runBuffered`). */
type Run = (
    command: string,
    arguments_: string[],
    environment?: NodeJS.ProcessEnv,
) => Promise<void>;

/**
 * The buffered-child-output stanza every concurrent spawn shares: the
 * body runs children through one buffer, and the finally prints the
 * block whole — label first — however the body ends, so interleaved
 * children stay readable and a failure keeps its own diagnostics
 * together. `buffer: false` inherits stdio instead (the single-child
 * case); `onlyFailures` prints the block of a body that failed alone;
 * `settleMs` waits after the flush, success or not — the settle
 * that has always followed a measured run on Windows.
 */
async function runBuffered(
    options: {
        buffer?: boolean;
        label?: string;
        onlyFailures?: boolean;
        settleMs?: number;
    },
    body: (run: Run) => Promise<void>,
): Promise<void> {
    const buffered = options.buffer ?? true;
    const output: string[] = [];
    let failed = true;
    try {
        await body((command, arguments_, environment = process.env) =>
            runAsync(
                command,
                arguments_,
                environment,
                buffered ? output : undefined,
            ),
        );
        failed = false;
    } finally {
        if (output.length > 0 && (failed || !options.onlyFailures)) {
            process.stdout.write(`${options.label ?? ""}${output.join("")}`);
        }
        if (options.settleMs !== undefined) {
            await new Promise((done) => setTimeout(done, options.settleMs));
        }
    }
}

/** The bblitec invocation for a scene: `--scene <id>` for a registry entry
 *  (whose CompileOptions the compiler reads from the registry directly), or
 *  explicit flags for an ad-hoc source or derived scene (`twinScene`,
 *  `attributionScene`). */
function compilerArguments(scene: SceneDefinition): string[] {
    if (isRegisteredScene(scene)) {
        return [join(compilerDistSource(), "cli.js"), "--scene", scene.id];
    }
    const arguments_ = [
        join(compilerDistSource(), "cli.js"),
        ...(scene.page
            ? [
                  scene.page.path,
                  ...(scene.page.root ? ["--site-root", scene.page.root] : []),
                  ...(scene.page.publicDir
                      ? ["--site-public-dir", scene.page.publicDir]
                      : []),
                  ...(scene.page.entry
                      ? ["--page-entry", scene.page.entry]
                      : []),
              ]
            : [scene.source]),
        ...(scene.publicDir ? ["--public-dir", scene.publicDir] : []),
        "--out",
        scene.output,
        "--title",
        scene.title,
        "--public-url",
        pinnedLabPublicUrl(),
    ];
    if (scene.parity?.referenceSearch !== undefined) {
        arguments_.push("--search", scene.parity.referenceSearch);
        arguments_.push("--initial-search", "");
    }
    for (const condition of scene.conditions ?? [])
        arguments_.push("--condition", condition);
    if (sceneIdDiagnostics(scene)) {
        arguments_.push("--id-diagnostics");
    }
    return arguments_;
}

/** `--cold`: regenerate, recompile shaders and reconfigure regardless of
 *  what the records say. */
function coldBuild(): boolean {
    return process.env.BBLITE_COLD_BUILD === "1";
}

async function compile(idOrSource: string): Promise<void> {
    await compileScenes(
        idOrSource === "all" ? scenes : [resolveScene(idOrSource)],
    );
}

/**
 * Generates each stale scene, then specializes the physics debug geometry
 * of each one a physics viewer reaches from its own build's construction
 * (`specializePhysicsDebugGeometry`).
 */
async function compileScenes(
    selected: readonly SceneDefinition[],
): Promise<void> {
    // A scene whose recorded inputs are unchanged is not generated again:
    // its tree already holds what the compiler would write. What a hit
    // still owes is the build stamp, which follows the native sources the
    // input digest does not cover (`src/generation-stamp.ts`).
    const cold = coldBuild();
    const stale: SceneDefinition[] = [];
    let refreshedStamps = 0;
    for (const scene of selected) {
        if (!cold && generationIsCurrent(scene, compilerArguments(scene))) {
            if (refreshBuildStamp(scene.output)) refreshedStamps += 1;
        } else {
            stale.push(scene);
        }
    }
    const upToDate = selected.length - stale.length;
    if (upToDate > 0) {
        console.log(
            `compile: ${upToDate} of ${selected.length} scene(s) up to date` +
                (refreshedStamps > 0
                    ? `, ${refreshedStamps} build stamp(s) refreshed.`
                    : "."),
        );
    }
    if (stale.length === 0) return;
    // Each scene is a separate Node process writing to its own output
    // directory, so there is nothing to serialize -- the sequential loop
    // spent two minutes running one interpreter at a time. Node is far
    // lighter than MSVC, so this is bounded by threads alone. A single
    // scene keeps its output on the console.
    const inFlight =
        concurrencyOverride("BBLITE_PARALLEL_COMPILES") ??
        availableParallelism();
    if (stale.length > 1) {
        console.log(`Compiling ${stale.length} scenes, ${inFlight} at a time.`);
    }
    const generations = new Map<
        string,
        { startedAt: number; durationMs: number; physicsViewer: boolean }
    >();
    // The longest generations start first: in registry order the largest
    // applications, registered last, used to finish the stage alone.
    await runConcurrently(
        orderByHistoricalCost(stale, (scene) =>
            historicalGenerationCostMs(scene.id),
        ),
        inFlight,
        (scene) => scene.id,
        (scene) =>
            runBuffered({ buffer: stale.length > 1 }, async (run) => {
                const arguments_ = compilerArguments(scene);
                const startedAt = Date.now();
                await run(
                    process.execPath,
                    [...COMPILER_NODE_FLAGS, ...arguments_],
                    buildConditionsEnvironment(scene.conditions ?? []),
                );
                const durationMs = Date.now() - startedAt;
                const physicsViewer = compiledSceneReaches(
                    scene.output,
                    "physics:viewer",
                );
                generations.set(scene.id, {
                    startedAt,
                    durationMs,
                    physicsViewer,
                });
                if (!physicsViewer)
                    recordGeneration(scene, arguments_, startedAt);
            }),
        { completed: "compiled" },
    );
    // The emitted extraction entry executes only admitted startup construction.
    // Keep native bootstrap builds serialized; the ordinary compile pool remains
    // independent and no renderer or physics frame runs during this stage.
    for (const scene of stale) {
        const generation = generations.get(scene.id)!;
        if (!generation.physicsViewer) continue;
        const specializedAt = Date.now();
        await specializePhysicsDebugGeometry(scene);
        // Its cost is its own generation and specialization, not the wait
        // for the rest of the pool between them.
        recordGeneration(
            scene,
            compilerArguments(scene),
            generation.startedAt,
            {
                durationMs: generation.durationMs + Date.now() - specializedAt,
            },
        );
    }
}

/**
 * The byte-identical no-query twin of a registry scene: the same source
 * compiled without the pinned parity query (`--search`), so the branch the
 * corpus source takes for a live page — a running physics world, an
 * animating manager, a spawning emitter — is the branch the native run
 * takes. It lands in its own trees (`twinTree`). An interaction check
 * declares `twin: true` to run against it.
 */
function twinScene(scene: SceneDefinition): SceneDefinition {
    const twin = { ...scene, ...twinTree(scene.id) };
    if (scene.parity === undefined) return twin;
    const { referenceSearch, ...parity } = scene.parity;
    void referenceSearch;
    return { ...twin, parity };
}

/** `process` for a twin: generate, compile shaders, build — each stage
 *  skipped when its record says the tree is current. */
async function processTwin(
    twin: SceneDefinition,
    requireDrawAttribution = false,
): Promise<void> {
    requireDevelopmentPreflight({
        browser: false,
        ...compiledSceneLibraries(twin.output),
        shaders: true,
    });
    await compileScenes([twin]);
    if (
        requireDrawAttribution &&
        !compiledSceneReaches(twin.output, "renderer:scene")
    ) {
        throw new Error("Draw attribution requires the scene renderer.");
    }
    await shaderStage([twin]).body();
    await buildScenes([twin]);
}

async function specializePhysicsDebugGeometry(
    scene: SceneDefinition,
): Promise<void> {
    requireDevelopmentPreflight({
        browser: false,
        ...compiledSceneLibraries(scene.output),
        shaders: false,
    });
    await buildScenes([scene]);
    const construction = computeBuildStamp(scene.output);
    const directory = resolve(artifactDirectory("physics-constructor-inputs"));
    mkdirSync(directory, { recursive: true });
    const inputPath = join(directory, `${scene.id}.json`);
    console.log(
        `physics debug geometry: extracting construction inputs for ${scene.id}.`,
    );
    // The tree just built is the one whose construction inputs generation
    // folds in: an ambient `BBLITE_NATIVE_EXE` (a diagnostic override for
    // measuring commands) must not redirect generation to a foreign binary,
    // so the scene's own build is named directly. The run still goes
    // through the measured-run gate: the payload beside the executable is
    // verified and the npm_* variables are scrubbed.
    runMeasured(resolveNativeExecutable(undefined, scene), {
        generatedDirectory: scene.output,
        arguments: ["--physics-constructor-inputs", inputPath],
        timeoutMs: 60_000,
    });
    const entries = await materializePhysicsDebugCatalog(
        JSON.parse(readFileSync(inputPath, "utf8")),
    );
    const manifestPath = join(scene.output, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        inputs: string[];
    };
    const setup = buildSetup();
    const compiler = setup.windows?.compiler ?? setup.tools.cxx;
    // Unlike ordinary scene generation this producer executes native shaping
    // inputs; those sources therefore participate in generation invalidation.
    manifest.inputs = [
        ...new Set([
            ...manifest.inputs,
            setup.cmake,
            ...(compiler ? [compiler] : []),
            ...construction.inputs
                .filter((input) => input.path.startsWith("native/"))
                .map((input) => input.path),
        ]),
    ].sort();
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    // The compiler is its emitted JavaScript, by content as the generation
    // stamp digests it: the build wrapper's stamp keys dist reuse on source
    // mtimes, which a checkout moves without changing a byte.
    const sourceAndAssets = contentFingerprint([
        ...manifest.inputs,
        join(scene.output, "assets"),
        compilerDistSource(),
        "package-lock.json",
        "upstream",
    ]);
    const nativeTools = {
        cmake: toolIdentity(setup.cmake),
        compiler: compiler ? toolIdentity(compiler) : setup.generator,
        generator: setup.generator,
        backend: setup.backend,
    };
    writeFileSync(
        join(scene.output, physicsDebugCatalogPath),
        renderPhysicsDebugCatalog(entries),
    );
    writeFileSync(
        join(scene.output, "physics-debug-geometry.json"),
        `${JSON.stringify(
            {
                version: 1,
                sourceAndAssets,
                nativeTools,
                construction,
                entries: entries.map((entry) => ({
                    descriptor: entry.descriptor,
                    shapeIdentity: entry.shapeIdentity,
                    geometry: hashEntries([JSON.stringify(entry.geometry)]),
                    positions: entry.geometry.positions.length / 3,
                    triangles: entry.geometry.indices.length / 3,
                })),
            },
            null,
            2,
        )}\n`,
    );
    refreshBuildStamp(scene.output);
    console.log(
        `physics debug geometry: materialized ${entries.length} complete shape descriptor(s).`,
    );
}

/**
 * `scene -- parity <id|all>`: the gate on every measured backend
 * (`measuredBackends`: both by default), or one of its modes — `--runs N`
 * (stability), `--geometry` (copy-task attachments), `--attribute` (the
 * instrumented twin). `rest` is forwarded verbatim to each `all` child.
 */
async function parity(
    idOrSource: string,
    parsed: ParityArguments,
    rest: readonly string[],
): Promise<void> {
    if (idOrSource === "all") {
        const perScene = [
            ["--attribute", parsed.attribute],
            ["--geometry", parsed.geometry],
            ["--runs", parsed.runs !== undefined],
            ["--actual", parsed.actual !== undefined],
            ["--seek", parsed.seekSeconds !== undefined],
        ] as const;
        const refused = perScene.filter(([, set]) => set);
        if (refused.length > 0)
            throw new Error(
                `parity: ${refused.map(([flag]) => flag).join(", ")} requires one scene id or source path.`,
            );
        const measured = scenes.filter((scene) => scene.parity);
        const audioScenes: SceneDefinition[] = [];
        const parallelScenes: SceneDefinition[] = [];
        for (const scene of measured) {
            (compiledSceneReaches(scene.output, "audio:engine")
                ? audioScenes
                : parallelScenes
            ).push(scene);
        }
        // One child process per scene, not one promise: a scene that loses
        // its GPU device or crashes a native run takes only itself down,
        // and the process-global capture switches (`BBLITE_CAPTURE_UI`,
        // `--gpu-debug`) stay per child.
        // A flat eight, and unlike the other stages it is not derived
        // from the machine -- because the resource it was expected to
        // bind on turned out not to bind at all. Sampling dedicated GPU
        // memory through a whole registry sweep: 0.28 GB per concurrent
        // scene, 2.25 GB attributable at eight at a time, and 2.09 GB at
        // sixteen (scenes finish sooner, so fewer overlap). That fits a
        // 4 GB card beside a desktop, so scaling it to the adapter would
        // add a platform probe to guard a limit nothing reaches.
        //
        // What does bind is GPU throughput. Measuring all 57 scenes:
        // 195.5s at one, 100.0s at two, 52.8s at four, 33.6s at eight,
        // 26.0s at sixteen -- doubling past eight buys 23%. Eight takes
        // the knee of that curve without assuming a workstation GPU;
        // every level produced byte-identical differential reports.
        const inFlight = concurrencyOverride("BBLITE_PARALLEL_PARITY") ?? 8;
        if (inFlight > 1) {
            console.log(
                `Measuring ${measured.length} scenes, ${inFlight} at a time ` +
                    `(${audioScenes.length} audio scenes serialized).`,
            );
        }
        // The children are scene-command.js processes themselves, and they
        // inherit this process's environment — which `holdDistLock` marked
        // when it claimed the lock, so the first finished child cannot
        // unlink it from under the rest of the run.
        const measureBatch = async (
            batch: readonly SceneDefinition[],
            limit: number,
        ): Promise<void> =>
            runConcurrently(
                batch,
                limit,
                (scene) => scene.id,
                (scene) =>
                    runBuffered(
                        {
                            buffer: limit > 1,
                            // The settle that has always followed a measured
                            // run on Windows; per worker rather than per
                            // scene.
                            ...(process.platform === "win32"
                                ? { settleMs: 500 }
                                : {}),
                        },
                        (run) =>
                            run(process.execPath, [
                                join(compilerDistSource(), "scene-command.js"),
                                "parity",
                                scene.id,
                                ...rest,
                            ]),
                    ),
                {
                    // A saturated adapter can occasionally reject one child
                    // even though the same scene is healthy in isolation.
                    // Drain the parallel batch, then give only those failures
                    // one exclusive attempt. A repeat still fails the sweep.
                    retryFailuresSequentially: limit > 1,
                },
            );
        // LabSound owns a process-global hardware device. Separate native
        // processes do not make simultaneous contexts safe on Windows: the
        // contexts can race while tearing down and both exit with an access
        // violation. Keep the GPU-only bulk parallel, then give each scene
        // whose generated manifest reaches audio:engine exclusive ownership.
        const failures: string[] = [];
        for (const [batch, limit] of [
            [parallelScenes, inFlight],
            [audioScenes, 1],
        ] as const) {
            try {
                await measureBatch(batch, limit);
            } catch (error) {
                failures.push((error as Error).message);
            }
        }
        if (failures.length > 0) {
            throw new Error(failures.join("\n  "));
        }
        console.log(
            `All ${measured.length} scenes measured within their gates.`,
        );
        return;
    }
    const scene = resolveScene(idOrSource);
    if (!scene.parity)
        throw new Error(`Scene '${scene.id}' has no parity definition.`);
    const backends = measuredBackends(parsed.backend, "parity");
    if (parsed.runs !== undefined) {
        for (const backend of backends) {
            runStabilityReport(scene, {
                backend,
                runs: parsed.runs,
                singleSample: parsed.singleSample,
                ...(parsed.seekSeconds !== undefined
                    ? { seekSeconds: parsed.seekSeconds }
                    : {}),
            });
        }
        return;
    }
    if (parsed.geometry) {
        const { runGeometryOutputDiagnostics } =
            await import("./geometry-output-diagnostics.js");
        await runGeometryOutputDiagnostics(scene, {
            backends,
            recaptureReference: parsed.recaptureReference,
            ...(parsed.seekSeconds !== undefined
                ? { seekSeconds: parsed.seekSeconds }
                : {}),
        });
        return;
    }
    const gate = {
        ...(parsed.seekSeconds !== undefined
            ? { seekSeconds: parsed.seekSeconds }
            : {}),
        ...(parsed.without !== undefined ? { without: parsed.without } : {}),
        ...(parsed.actual !== undefined ? { actual: parsed.actual } : {}),
        attribute: parsed.attribute,
        recaptureReference: parsed.recaptureReference,
        noFail: parsed.noFail,
    };
    if (parsed.attribute) {
        if (
            !existsSync(scene.parity.reference.path) &&
            !parsed.recaptureReference
        ) {
            throw new Error(
                `Attribution requires the source scene's reference: ${scene.parity.reference.path}.`,
            );
        }
        const twin = attributionScene(scene);
        copyAttributionReferences(scene, twin);
        await processTwin(twin, true);
        // The twin is its own build: an ambient executable override names
        // the source scene's binary, which renders no attribution buffers.
        await withEnvironment("BBLITE_NATIVE_EXE", undefined, () =>
            runParityBackends(twin, backends, gate),
        );
        return;
    }
    await runParityBackends(scene, backends, gate);
}

/** The prebuilt libraries one scene links, or every one for the registry (undefined). */
function requiredLibraries(
    scene: SceneDefinition | undefined,
): ReturnType<typeof compiledSceneLibraries> {
    return scene
        ? compiledSceneLibraries(scene.output)
        : { labSound: true, rmlUi: true };
}

async function build(idOrSource: string): Promise<void> {
    const scene = idOrSource === "all" ? undefined : resolveScene(idOrSource);
    requireDevelopmentPreflight({
        browser: false,
        ...requiredLibraries(scene),
        shaders: false,
    });
    await buildScenes(scene ? [scene] : scenes);
}

/** A positive-integer environment override, rejected loudly if malformed. */
function concurrencyOverride(name: string): number | undefined {
    const value = process.env[name];
    if (!value) return undefined;
    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`${name} must be a positive integer (got '${value}').`);
    }
    return parsed;
}

/**
 * How many scenes compile at once, and how many jobs each is given.
 *
 * Every scene is an independent CMake project writing to its own build
 * directory, so the only shared resource is the machine. One scene alone
 * cannot use it: a registry-wide rebuild after a PAL edit leaves each
 * scene with a handful of dirty translation units, so the sequential loop
 * ran two or three compilers on a 32-core host.
 *
 * The budget is expressed in compiler processes rather than scenes,
 * because that is what costs memory -- MSVC on `pal_dawn.cpp` is the
 * heaviest translation unit here. Scenes in flight times jobs per scene
 * stays near the core count, and both halves are overridable for a
 * smaller machine.
 */
function buildConcurrency(): {
    scenes: number;
    jobsPerScene: number;
} {
    const override = concurrencyOverride;
    // One job per scene, and as many scenes as the machine can hold.
    //
    // Measured on a 24-core/32-thread, 69 GB host, rebuilding all 58
    // scenes after a `pal_dawn.cpp` edit: 246.7s sequential, then
    //
    //     32x1  25.9s     24x1  28.4s     16x2  30.6s
    //                     12x2  33.6s      8x3  42.3s
    //
    // Splitting the same budget the other way costs 15-33%: an
    // incremental rebuild leaves most scenes with one or two dirty
    // translation units, so a second job per scene has nothing to do
    // while a second scene always does. Threads beat cores by 9%, which
    // is real but much smaller than getting the split right.
    const jobsPerScene = override("BBLITE_SCENE_BUILD_JOBS") ?? 1;
    // Free memory never moved on the host above, so the memory term is
    // there for smaller machines.
    const compilerBudget = compilerProcessBudget();
    const scenesInFlight =
        override("BBLITE_PARALLEL_SCENES") ??
        Math.max(1, Math.floor(compilerBudget / jobsPerScene));
    return { scenes: scenesInFlight, jobsPerScene };
}

/**
 * Builds each scene, several at a time. Output is buffered per scene and
 * printed whole when that scene finishes, so interleaved compilers stay
 * readable and a failure keeps its own diagnostics together.
 *
 * A failure does not cancel the scenes already running: they are allowed
 * to finish so one broken scene does not hide the state of the rest, and
 * every failure is reported together at the end.
 */
async function buildScenes(
    selected: readonly (typeof scenes)[number][],
): Promise<void> {
    const { vcpkg, tools, environment, generator } = buildSetup();
    if (vcpkg) installVcpkgManifest(tools.vcpkg!, vcpkg.install, environment);
    if (selected.length === 1) {
        await runSceneBuild(
            selected[0]!,
            concurrencyOverride("BBLITE_SCENE_BUILD_JOBS"),
            false,
        );
        return;
    }
    const { scenes: inFlight, jobsPerScene } = buildConcurrency();
    console.log(
        `Building ${selected.length} scenes, ${inFlight} at a time ` +
            `(${jobsPerScene} jobs each).`,
    );
    await runConcurrently(
        orderByHistoricalCost(selected, (scene) =>
            historicalBuildCostMs(
                compiledBuildDirectory(scene.buildDirectory),
                generator,
            ),
        ),
        inFlight,
        (scene) => scene.id,
        (scene) => runSceneBuild(scene, jobsPerScene, true),
        { completed: "built" },
    );
}

/**
 * True when the build directory was configured with exactly the values
 * this invocation would pass. Anything unaccounted for -- a missing
 * cache, a value that differs, a generator switch -- configures again,
 * so the skip can only ever be taken when it changes nothing.
 */
function cacheMatchesConfiguration(
    buildDirectory: string,
    configureArguments: string[],
): boolean {
    if (process.env.BBLITE_COLD_BUILD === "1") {
        return false;
    }
    const cache = readCacheConfiguration(buildDirectory);
    if (!cache) {
        return false;
    }
    const generatorIndex = configureArguments.indexOf("-G");
    const generator =
        generatorIndex >= 0
            ? configureArguments[generatorIndex + 1]
            : undefined;
    if (generator !== undefined && cache.CMAKE_GENERATOR !== generator) {
        return false;
    }
    const passed = new Set<string>();
    for (const argument of configureArguments) {
        if (!argument.startsWith("-D")) {
            continue;
        }
        const separator = argument.indexOf("=");
        if (separator < 0) {
            return false;
        }
        const name = argument.slice(2, separator);
        const value = argument.slice(separator + 1);
        passed.add(name);
        const cached = cache[name];
        if (cached === undefined) {
            return false;
        }
        if (!sameCachePath(cached, value)) {
            return false;
        }
    }
    // The optional entries are compared in the unset direction too: a
    // cache still carrying BBLITE_SDL_DIR from a previous configure while
    // this invocation passes none would silently keep building against
    // the previous SDL3, so the absence has to reconfigure as much as a
    // changed value does.
    for (const name of ["BBLITE_SDL_DIR"]) {
        if (!passed.has(name) && cache[name]) {
            return false;
        }
    }
    return true;
}

/**
 * `--cold` reconfigures every build directory it touches instead of
 * trusting the cache comparison. Nothing should need it -- a mismatch
 * reconfigures on its own -- but the pre-push validation run has the
 * option of not depending on that reasoning at all.
 */
async function withColdBuild(
    parsed: ParsedFlags,
    body: () => Promise<void>,
): Promise<void> {
    if (!parsed.flags.has("--cold")) {
        await body();
        return;
    }
    await withEnvironment("BBLITE_COLD_BUILD", "1", body);
}

/** Build/process/validate flags which shape the compiled tree, not the runtime. */
async function withBuildOptions(
    command: "build" | "process" | "validate" | "syntax",
    parsed: ParsedFlags,
    body: () => Promise<void>,
): Promise<void> {
    const requestedBackend = parsed.values.get("--backend");
    const requestedCompiler = parsed.values.get("--compiler");
    const requestedShader = parsed.values.get("--shader");
    const withBackend = async (next: () => Promise<void>): Promise<void> => {
        if (requestedBackend === undefined) return next();
        await withEnvironment(
            "BBLITE_BACKEND",
            canonicalCompiledBackend(requestedBackend, command),
            next,
        );
    };
    const withCompiler = async (next: () => Promise<void>): Promise<void> => {
        if (requestedCompiler === undefined) return next();
        await withEnvironment(
            "BBLITE_DEV_COMPILER",
            canonicalDevelopmentCompiler(requestedCompiler),
            next,
        );
    };
    const withShader = async (next: () => Promise<void>): Promise<void> => {
        if (requestedShader === undefined) return next();
        await withEnvironment(
            "BBLITE_SHADER_TARGET",
            canonicalOfflineShaderTarget(requestedShader),
            next,
        );
    };
    await withBackend(() =>
        withCompiler(() => withShader(() => withColdBuild(parsed, body))),
    );
}

/**
 * Deployment merges into the previous payload. Remove obsolete files and
 * repair a missing or changed copy without rereading every unchanged asset.
 */
function prepareDeployment(scene: (typeof scenes)[number]): void {
    const build = resolve(scene.buildDirectory);
    const executable = readCacheConfiguration(build)?.CMAKE_CONFIGURATION_TYPES
        ? resolve(build, "Release")
        : build;
    for (const payload of deployedPayloads(
        executable,
        resolve(scene.output),
        build,
    )) {
        assertPackageChild(build, payload.deployed);
        const files = existsSync(payload.deployed)
            ? packageFiles(payload.deployed)
            : [];
        const expected = expectedPayload(payload);
        for (const path of payloadOrphans(payload, files, expected)) {
            rmSync(resolve(payload.deployed, path), { force: true });
        }
        invalidateStaleDeployment(payload, expected);
    }
}

/**
 * CMake cannot safely change a build tree's generator, compiler, make
 * program, toolchain, or vcpkg install root. Recreate only that disposable
 * scene tree before configure instead of leaving a poisoned cache behind.
 */
function resetIncompatibleBuildTree(
    buildDirectory: string,
    configureArguments: string[],
): void {
    const cache = readCacheConfiguration(buildDirectory);
    if (!cache) return;
    const incompatible = incompatibleCacheEntries(cache, configureArguments);
    if (incompatible.length === 0) return;
    const nativeRoot = resolve("native");
    const target = resolve(buildDirectory);
    const withinNative = relative(nativeRoot, target);
    if (
        withinNative === "" ||
        withinNative.startsWith("..") ||
        isAbsolute(withinNative)
    ) {
        throw new Error(
            `Refusing to replace compiler cache outside native/: ${target}.`,
        );
    }
    console.log(
        `build: ${incompatible.map((entry) => entry.name).join(", ")} changed; ` +
            `recreating incompatible disposable tree ${buildDirectory}.`,
    );
    rmSync(target, { recursive: true, force: true });
}

/**
 * The CMake arguments that configure `buildDirectory` for the program
 * generated in `output`.
 */
function configureArgumentsFor(
    output: string,
    buildDirectory: string,
): string[] {
    const { sdkArguments, generator, windows, backend, tools, vcpkg } =
        buildSetup();
    const configureArguments = [
        "-S",
        "native",
        "-B",
        buildDirectory,
        "-DCMAKE_BUILD_TYPE=Release",
        `-DBBLITE_GENERATED_DIR=${resolve(output)}`,
        "-G",
        generator,
        ...sdkArguments,
    ];
    configureArguments.push(
        `-DBBLITE_BACKEND=${backend}`,
        `-DBBLITE_NATIVE_CACHE=${process.env.BBLITE_NATIVE_CACHE === "0" ? "OFF" : "ON"}`,
        `-DBBLITE_CCACHE=${tools.ccache ?? "BBLITE_CCACHE-NOTFOUND"}`,
        `-DBBLITE_CHECKED_HANDLES=${process.env.BBLITE_CHECKED_HANDLES === "1" ? "ON" : "OFF"}`,
        `-DBBLITE_DAWN_DIR=${tools.dawnDirectory}`,
        `-DBBLITE_LABSOUND_DIR=${tools.labSoundDirectory}`,
        `-DBBLITE_RMLUI_DIR=${tools.rmlUiDirectory}`,
    );
    // An SDL3 install to use instead of the toolchain's. Forwarded like
    // BBLITE_BACKEND so a whole-matrix run can be pointed at one build,
    // and included in the cache comparison below so switching it always
    // reconfigures rather than silently keeping the previous SDL3.
    const sdlDirectory = process.env.BBLITE_SDL_DIR;
    if (sdlDirectory) {
        configureArguments.push(`-DBBLITE_SDL_DIR=${resolve(sdlDirectory)}`);
    }
    if (windows) {
        configureArguments.push(
            `-DCMAKE_MAKE_PROGRAM=${windows.ninja}`,
            `-DCMAKE_CXX_COMPILER=${windows.compiler}`,
        );
    } else if (tools.cxx) {
        configureArguments.push(`-DCMAKE_CXX_COMPILER=${tools.cxx}`);
    }
    if (vcpkg) {
        configureArguments.push(
            `-DCMAKE_TOOLCHAIN_FILE=${vcpkg.toolchain}`,
            `-DVCPKG_INSTALLED_DIR=${vcpkg.install.installedDirectory}`,
            `-DVCPKG_TARGET_TRIPLET=${vcpkg.install.triplet}`,
            `-DVCPKG_MANIFEST_FEATURES=${vcpkg.install.features.join(";")}`,
            // The shared install is made current once per population run
            // (`ensureDevelopmentVcpkgInstall`); a configure runs no vcpkg.
            "-DVCPKG_MANIFEST_INSTALL=OFF",
        );
    }
    return configureArguments;
}

/**
 * Configures `buildDirectory` for the program in `output`, only when the cache
 * does not already hold exactly what this invocation would set — or when a
 * configure input (CMakeLists.txt, vcpkg.json, the scene's features.cmake) is
 * newer than the cache. The generator would re-run CMake for the latter
 * itself, inside the build; configuring it here keeps the output attributed to
 * the step that ran.
 */
async function configureBuildTree(
    output: string,
    buildDirectory: string,
    run: Run,
): Promise<void> {
    const { cmake, environment } = buildSetup();
    refreshBuildStamp(output);
    const configureArguments = configureArgumentsFor(output, buildDirectory);
    resetIncompatibleBuildTree(buildDirectory, configureArguments);
    if (
        !cacheMatchesConfiguration(buildDirectory, configureArguments) ||
        generatorWouldReconfigure(buildDirectory, output)
    )
        await run(cmake, configureArguments, environment);
}

async function runSceneBuild(
    scene: (typeof scenes)[number],
    jobsPerScene: number | undefined,
    captureOutput: boolean,
): Promise<void> {
    const { cmake, environment } = buildSetup();
    scene = {
        ...scene,
        buildDirectory: compiledBuildDirectory(scene.buildDirectory),
    };
    await runBuffered(
        { buffer: captureOutput, label: `--- ${scene.id}\n` },
        async (run) => {
            await configureBuildTree(scene.output, scene.buildDirectory, run);
            prepareDeployment(scene);
            await run(
                cmake,
                [
                    "--build",
                    scene.buildDirectory,
                    "--config",
                    "Release",
                    "--parallel",
                    // Without a count ninja takes the whole machine, which
                    // is wrong once scenes run beside each other.
                    ...(jobsPerScene === undefined
                        ? []
                        : [String(jobsPerScene)]),
                ],
                environment,
            );
        },
    );
}

/**
 * `scene -- syntax <id|generated|all>`: the generated C++ checked by the
 * build's compiler (`SyntaxCheck`), each program configured in one of the few
 * build trees the command keeps, `native/build-syntax-*`.
 */
async function runSyntax(target: string): Promise<void> {
    const outputs =
        target === "all"
            ? scenes.map(({ output }) => output)
            : [
                  existsSync(join(target, "features.cmake"))
                      ? target
                      : resolveScene(target).output,
              ];
    requireDevelopmentPreflight({
        browser: false,
        labSound: true,
        rmlUi: true,
        shaders: false,
    });
    const { cmake, environment, vcpkg, tools } = buildSetup();
    if (vcpkg) installVcpkgManifest(tools.vcpkg!, vcpkg.install, environment);
    const { scenes: inFlight } = buildConcurrency();
    const check = new SyntaxCheck(environment);
    const { trees, release } = claimBuildTrees(
        Math.min(inFlight, outputs.length),
        (index) =>
            compiledBuildDirectory(join("native", `build-syntax-${index}`)),
    );
    process.on("exit", release);
    const free = [...trees];
    await runConcurrently(
        outputs,
        trees.length,
        (output) => output,
        async (output) => {
            const buildDirectory = free.pop()!;
            try {
                await runBuffered(
                    { label: `--- ${output}\n`, onlyFailures: true },
                    async (run) => {
                        await configureBuildTree(output, buildDirectory, run);
                        const headers = precompiledHeaderTargets(
                            compileCommands(buildDirectory),
                        );
                        if (headers.length > 0)
                            await run(
                                cmake,
                                [
                                    "--build",
                                    buildDirectory,
                                    "--target",
                                    ...headers,
                                ],
                                environment,
                            );
                    },
                );
                await check.run(
                    output,
                    buildDirectory,
                    outputs.length === 1 ? inFlight : 1,
                );
            } finally {
                free.push(buildDirectory);
            }
        },
    );
    console.log(
        `syntax: ${check.units} generated units of ${outputs.length} program(s) compile.`,
    );
}

/** One validation stage. Individual tools own their reuse records. */
interface Stage {
    name: string;
    body: () => Promise<void>;
}

/** Each selected shader directory reuses its own content checkpoint. */
function shaderStage(selected: readonly SceneDefinition[]): Stage {
    const setup = buildSetup();
    return {
        name: "shaders",
        body: async () => {
            const directories = selected
                .map((scene) => resolve(scene.output, "upstream", "shaders"))
                .filter(existsSync);
            if (directories.length === 0) return;
            const { compileOfflineShaders, formatShaderCompilation } =
                await import("./compile-shaders.js");
            console.log(
                formatShaderCompilation(
                    await compileOfflineShaders({
                        directories,
                        target: shaderTarget(),
                        tools: setup.tools,
                        environment: setup.environment,
                        cold: coldBuild(),
                    }),
                ),
            );
        },
    };
}

async function processScene(idOrSource: string): Promise<void> {
    requireDevelopmentPreflight({
        browser: true,
        labSound: idOrSource === "all",
        rmlUi: idOrSource === "all",
        shaders: true,
    });
    const selected = idOrSource === "all" ? scenes : [resolveScene(idOrSource)];
    await compile(idOrSource);
    await shaderStage(selected).body();
    if (idOrSource === "all") {
        await buildScenes(scenes);
        return;
    }
    await build(idOrSource);
}

/**
 * `scene -- validate <id|all>`: the validation bundle. Chains the
 * existing stages — compile, shaders, build, parity, the published-table
 * check — with one summary line per stage, stopping at the first failure
 * (later stages would measure the stale result of the failed one) and
 * preserving every artifact the completed stages wrote. The parity stage
 * measures every compiled backend (`measuredBackends`), both by default.
 */
async function runValidate(
    idOrSource: string,
    parsed: ParsedFlags,
): Promise<void> {
    // Resolve the selection (and the backend story) before any stage
    // spends time on an id that cannot mean anything.
    const scene = idOrSource === "all" ? undefined : resolveScene(idOrSource);
    const requestedBackend = parsed.values.get("--backend");
    requireDevelopmentPreflight({
        browser: true,
        ...requiredLibraries(scene),
        shaders: true,
    });
    const selectedScenes = scene ? [scene] : scenes;
    const parityRest =
        requestedBackend !== undefined ? ["--backend", requestedBackend] : [];
    const stages: Stage[] = [
        // Generation keeps its own per-scene records and `compile` skips a
        // current scene itself, so the stage carries no checkpoint.
        { name: "compile", body: () => compile(idOrSource) },
        shaderStage(selectedScenes),
        {
            name: "build",
            body: () => build(idOrSource),
        },
        {
            name: `parity (${measuredBackends(requestedBackend, "validate").join(", ")})`,
            body: () =>
                parity(
                    idOrSource,
                    parityArgumentsFrom(
                        parseFlags(parityRest, PARITY_FLAGS, "parity"),
                    ),
                    parityRest,
                ),
        },
        {
            name: "verify-status",
            body: async () => {
                // A single-scene validate answers for that scene's row;
                // other rows may be legitimately unmeasured on this
                // checkout.
                const { problems } = verifyStatus(
                    scene ? { sceneId: scene.id } : {},
                );
                if (problems.length > 0) {
                    for (const problem of problems) {
                        console.error(problem);
                    }
                    throw new Error(
                        `${problems.length} published value(s) disagree with the measured reports.`,
                    );
                }
            },
        },
    ];
    let failedStage: string | undefined;
    for (const stage of stages) {
        if (failedStage !== undefined) {
            console.log(
                `validate: ${stage.name} skipped (an earlier stage failed).`,
            );
            continue;
        }
        const started = Date.now();
        const seconds = (): string =>
            ((Date.now() - started) / 1000).toFixed(1);
        try {
            await stage.body();
            console.log(`validate: ${stage.name} ok (${seconds()}s).`);
        } catch (error) {
            failedStage = stage.name;
            console.error(
                `validate: ${stage.name} FAILED (${seconds()}s): ${
                    (error as Error).message
                }`,
            );
        }
    }
    if (failedStage !== undefined) {
        throw new Error(
            `validate: ${failedStage} failed; later stages skipped. ` +
                "Artifacts from the completed stages are preserved under artifacts/ and generated/ for inspection.",
        );
    }
    console.log(
        `validate: all ${stages.length} stages passed for ${idOrSource}.`,
    );
}

/**
 * `scene -- survey <entry>`: how far a program is from compiling, before any
 * work on it. `api/report.html` holds the pinned declarations it references,
 * credited by the collected evidence; `inventory.md` and `inventory.json`
 * what the compiler refuses over it. `all` inventories every registered
 * scene, the refusals ranked by the scenes they block; `npm run api` reports
 * their readiness.
 */
async function runSurvey(name: string, parsed: ParsedFlags): Promise<void> {
    const all = name === "all";
    const scene = all ? undefined : resolveScene(name);
    const entryPath = resolve(name);
    const directory = resolve(
        artifactDirectory(
            "survey",
            all || !existsSync(entryPath)
                ? name
                : `${basename(dirname(entryPath))}-${parse(entryPath).name}`,
        ),
    );
    if (scene) {
        const { writeProjectApiReport } = await import("./api-command.js");
        await writeProjectApiReport(
            resolve(scene.source),
            join(directory, "api"),
        );
    }
    const { surveyRefusals } = await import("./refusal-survey.js");
    const previousPath = parsed.values.get("--previous");
    const crashed = await surveyRefusals({
        programs: all ? scenes.map(({ id }) => id) : [name],
        adHoc: adHocSceneOptionsFrom(parsed),
        directory,
        rank: all ? "blocks" : "weight",
        ...(previousPath !== undefined ? { previousPath } : {}),
    });
    console.log(`Survey: ${directory}`);
    if (crashed.length > 0)
        throw new Error(
            `survey: the compiler crashed on ${crashed.join(", ")}; inventory.json holds each trace.`,
        );
}

/**
 * `scene -- show <id> [--activation|--adaptations|--provenance]`: the
 * registry entry, or one of the records generation writes beside the
 * tree — which features are on and why, which adaptations the tree
 * carries and at what risk, which pinned symbols were lowered.
 */
function runShow(idOrSource: string, parsed: ParsedFlags): void {
    const scene = resolveScene(idOrSource);
    const views = ["--activation", "--adaptations", "--provenance"].filter(
        (flag) => parsed.flags.has(flag),
    );
    if (views.length === 0) {
        console.log(JSON.stringify(scene, null, 2));
        return;
    }
    for (const view of views) {
        if (view === "--activation") {
            console.log(
                formatFeatureActivation(
                    readFeatureActivation(scene.output, scene.id),
                ),
            );
        } else if (view === "--adaptations") {
            console.log(
                formatAdaptations(readAdaptations(scene.output, scene.id)),
            );
        } else {
            console.log(
                formatProvenance(readProvenance(scene.output, scene.id)),
            );
        }
    }
}

const STATUS_MODES = [
    {
        name: "records (default)",
        flags: { value: [...AD_HOC_SOURCE_FLAGS] },
        summary: "read the generation, payload and executable stamps",
    },
    {
        name: "--run",
        trigger: "--run",
        flags: {
            value: ["--backend", ...AD_HOC_SOURCE_FLAGS],
            boolean: ["--run", "--gpu-debug"],
        },
        summary: "also render one frame under the identity gate",
    },
] as const satisfies readonly CommandMode[];

/**
 * `scene -- status <id> [--run]`: is the generated tree current for the
 * registry entry, is the payload beside the executable the tree's, and
 * does the binary carry the tree's build stamp — read from the binary's
 * bytes, so no window opens; `--run` renders one frame under the
 * measured-run identity gate as well.
 */
function runStatus(idOrSource: string, parsed: ParsedFlags): boolean {
    const run = selectMode("status", parsed, STATUS_MODES) === "--run";
    const backend = optionalBackend(parsed, "status");
    if (run) holdDistLock(`status ${idOrSource}`);
    const scene = resolveScene(idOrSource);
    const measured = backend === undefined ? undefined : [backend];
    const executable = resolveNativeExecutable(undefined, scene, measured);
    const status = readSceneStatus(
        scene.output,
        measuredBuildDirectory(scene, measured),
        executable,
        generationIsCurrent(scene, compilerArguments(scene)),
    );
    console.log(formatSceneStatus(scene.id, status));
    if (run && status.executableExists) {
        const screenshot = resolve(
            artifactDirectory("status", `${scene.id}.png`),
        );
        runMeasured(executable, {
            generatedDirectory: scene.output,
            ...(backend !== undefined ? { backend } : {}),
            ...(scene.parity?.nativeEnvironment !== undefined
                ? { environment: scene.parity.nativeEnvironment }
                : {}),
            frame: 0,
            screenshot,
        });
        console.log(
            `  one-frame run under the identity gate: ok (${screenshot})`,
        );
    }
    return status.current;
}

const CHECK_MODES = [
    {
        name: "native (default)",
        flags: { value: ["--backend", "--phase"], boolean: ["--keep"] },
        summary: "run declared native phases on measured backends",
    },
    {
        name: "--observe",
        trigger: "--observe",
        flags: { boolean: ["--observe", "--headed"] },
        summary: "run the check's browser observation (--headed)",
    },
] as const satisfies readonly CommandMode[];

/**
 * `scene -- check <check-id>`: the declared interaction check, against
 * the scene's own tree or — for a check declaring `twin: true` — the
 * byte-identical no-query twin this command generates and builds first;
 * with `--observe`, the check's browser observation instead.
 */
async function runDeclaredCheck(
    checkId: string,
    parsed: ParsedFlags,
): Promise<boolean> {
    const mode = selectMode("check", parsed, CHECK_MODES);
    if (mode === "--observe") {
        await runDeclaredObserve(checkId, parsed);
        return true;
    }
    const spec = readCheckSpec(checkId);
    const scene = resolveScene(spec.scene);
    const tree = spec.twin ? twinScene(scene) : scene;
    if (spec.twin) await processTwin(tree);
    const phase = parsed.values.get("--phase");
    const backends = measuredBackends(parsed.values.get("--backend"), "check");
    const verdict = await runCheck({
        checkId,
        scene,
        spec,
        target: {
            output: tree.output,
            buildDirectory: measuredBuildDirectory(tree, backends),
            executable: resolveNativeExecutable(undefined, tree, backends),
        },
        backends,
        ...(phase !== undefined ? { phase } : {}),
        keep: parsed.flags.has("--keep"),
    });
    return verdict.ok;
}

async function runDeclaredObserve(
    checkId: string,
    parsed: ParsedFlags,
): Promise<void> {
    const spec = readCheckSpec(checkId);
    if (spec.observe === undefined) {
        throw new Error(
            `check ${checkId} declares no browser observation ('observe').`,
        );
    }
    await runObserve({
        checkId,
        scene: resolveScene(spec.scene),
        spec: spec.observe,
        noQueryTwin: spec.twin === true,
        headed: parsed.flags.has("--headed"),
    });
}

/** One dispatcher command: its bare argument, flags (its modes' own when it
 *  has modes), one-line summary, and whether it holds the dist lock. */
interface CommandSpec {
    name: string;
    argument?: string;
    flags?: FlagSpec;
    summary: string;
    modes?: readonly CommandMode[];
    lock: boolean;
}

function commandFlags({ flags, modes }: CommandSpec): FlagSpec {
    return flags ?? modeFlags(modes ?? []);
}

const SCENE_ARGUMENT = "<id|source.ts>";
const SCENE_OR_ALL_ARGUMENT = "<id|source.ts|all>";

const COMMANDS: readonly CommandSpec[] = [
    {
        name: "help",
        argument: "[command]",
        flags: {},
        summary: "print this usage, or one command's (also <command> --help)",
        lock: false,
    },
    {
        name: "doctor",
        flags: {},
        summary: "toolchain preflight report",
        lock: true,
    },
    {
        name: "setup",
        flags: {},
        summary:
            "install the vcpkg manifest and build the pinned Dawn, Tint, LabSound and RmlUi",
        lock: true,
    },
    {
        name: "list",
        flags: { boolean: ["--json"] },
        summary:
            "id, name, source and build directory of every registered scene",
        lock: false,
    },
    {
        name: "show",
        argument: SCENE_ARGUMENT,
        flags: {
            value: [...AD_HOC_SOURCE_FLAGS],
            boolean: ["--activation", "--adaptations", "--provenance"],
        },
        summary:
            "the registry entry; --activation (active features and why), --adaptations (by risk), --provenance (lowered pinned symbols) read the generated tree",
        lock: false,
    },
    {
        name: "status",
        argument: SCENE_ARGUMENT,
        modes: STATUS_MODES,
        summary:
            "generation record current, payload deployed, binary carries the tree's stamp (from its bytes); --run renders one frame under the identity gate",
        lock: false,
    },
    {
        name: "compile",
        argument: SCENE_OR_ALL_ARGUMENT,
        flags: {
            value: [...AD_HOC_SOURCE_FLAGS],
            boolean: ["--cold"],
        },
        summary: "generate C++, WGSL, assets and manifests",
        lock: true,
    },
    {
        name: "build",
        argument: SCENE_OR_ALL_ARGUMENT,
        flags: {
            value: ["--backend", "--compiler", ...AD_HOC_SOURCE_FLAGS],
            boolean: ["--cold"],
        },
        summary:
            "configure, build and deploy the generated tree (--backend sdl_gpu|dawn|both, --compiler auto|clangcl|msvc)",
        lock: true,
    },
    {
        name: "process",
        argument: SCENE_OR_ALL_ARGUMENT,
        flags: {
            value: [
                "--backend",
                "--compiler",
                "--shader",
                ...AD_HOC_SOURCE_FLAGS,
            ],
            boolean: ["--cold"],
        },
        summary:
            "compile, compile shaders (--shader d3d12|vulkan|metal|all|reflection) and build",
        lock: true,
    },
    {
        name: "validate",
        argument: SCENE_OR_ALL_ARGUMENT,
        flags: {
            value: [
                "--backend",
                "--compiler",
                "--shader",
                ...AD_HOC_SOURCE_FLAGS,
            ],
            boolean: ["--cold", "--gpu-debug"],
        },
        summary:
            "compile, shaders, build, parity on every compiled backend and the published-status check",
        lock: true,
    },
    {
        name: "clean",
        flags: {
            value: ["--cache-days"],
            boolean: [
                "--report",
                "--orphans",
                "--all",
                "--pch",
                "--dlls",
                "--artifacts",
            ],
        },
        summary:
            "disk hygiene: --report sizes; --orphans unowned trees and stray dist-*; --all owned build trees; --pch/--dlls duplicated payloads; --artifacts unowned artifacts; --orphans/--all/--artifacts prune superseded vcpkg installs and caches older than --cache-days (30)",
        lock: true,
    },
    {
        name: "parity",
        argument: SCENE_OR_ALL_ARGUMENT,
        summary:
            "golden vs native MAD gate on both backends (--backend one) plus their differential; --seek measures another pose against its own browser capture; --runs N re-renders N times (--single-sample at one sample); --geometry the impostor copy tasks; --attribute the draw-id twin",
        modes: PARITY_MODES,
        lock: true,
    },
    {
        name: "memory",
        argument: SCENE_OR_ALL_ARGUMENT,
        flags: MEMORY_FLAGS,
        summary:
            "working-set trend, retired mesh/geometry records and GC nodes after warm-up under the demo's gameplay tape (all = the application demos; --replay - idles)",
        lock: true,
    },
    {
        name: "capture",
        argument: SCENE_ARGUMENT,
        summary:
            "instrumented browser capture (--native: the native render capture; --seek-bracket: +-1 frame)",
        modes: CAPTURE_MODES,
        lock: true,
    },
    {
        name: "diff",
        argument: SCENE_OR_ALL_ARGUMENT,
        summary:
            "pair the browser and native captures: values, draws, shaders, palettes; --uniforms decodes browser uniform buffers (--size N, --module text); --compose composes every glTF material through the pin (all accepted)",
        modes: DIFF_MODES,
        lock: true,
    },
    {
        name: "diagnose",
        argument: SCENE_ARGUMENT,
        flags: MEASURE_FLAGS,
        summary: "parity, diff and diff --compose in one run",
        lock: true,
    },
    {
        name: "check",
        argument: "<check-id>",
        summary:
            "the declared interaction check (checks/<check-id>.json) on both backends; --keep reuses current phase outputs; --observe runs its browser observation instead (--headed shows it)",
        modes: CHECK_MODES,
        lock: true,
    },
    {
        name: "measure",
        argument: "<image.png>",
        flags: { value: ["--background"] },
        summary:
            "non-background bounding box, pixel count and channel means of a PNG",
        lock: false,
    },
    {
        name: "probe",
        argument: SCENE_ARGUMENT,
        flags: {
            value: [
                "--wgsl",
                "--term",
                "--with",
                "--replace-file",
                "--seek",
                ...AD_HOC_SOURCE_FLAGS,
            ],
            boolean: ["--gpu-debug"],
        },
        summary:
            "neutralize one WGSL term (or replace a file) in the deployed Dawn payload and re-render",
        lock: true,
    },
    {
        name: "neutrality",
        argument: "<baseline>",
        flags: {},
        summary:
            "cell-by-cell compare of report-differential.json against a saved parity directory",
        lock: true,
    },
    {
        name: "emission",
        argument: "<generated>",
        flags: { value: ["--previous"] },
        summary:
            "constructs the generated C++ of a program holds more or less often than --previous <generated>, an earlier generation of it",
        lock: false,
    },
    {
        name: "syntax",
        argument: "<id|generated|all>",
        flags: { value: ["--backend", "--compiler"], boolean: ["--cold"] },
        summary:
            "check the generated C++ with the build's compiler, flags and warnings, linking and running nothing (BBLITE_PARALLEL_SCENES compilers at once)",
        lock: true,
    },
    {
        name: "survey",
        argument: "<id|source.ts|page.html|all>",
        flags: { value: ["--previous", ...AD_HOC_SOURCE_FLAGS] },
        summary:
            "API readiness and compiler refusals of a program into artifacts/survey/; --previous <inventory.json> adds the change since an earlier one",
        lock: true,
    },
];

/** One command's usage entry: its invocation, summary, and any mode breakdown. */
function commandUsage(command: CommandSpec, modeFilter?: CommandMode): string {
    const invocation = [
        command.name,
        command.argument,
        usageFromSpec(commandFlags(command)),
    ]
        .filter((part) => part !== undefined && part !== "")
        .join(" ");
    const lines = [`  ${invocation}`, `      ${command.summary}`];
    const modes =
        modeFilter !== undefined ? [modeFilter] : (command.modes ?? []);
    if (modes.length > 0) {
        lines.push("      modes:");
        for (const mode of modes) {
            const flags = usageFromSpec(mode.flags);
            lines.push(
                `        ${mode.name}: ${flags !== "" ? `${flags} — ` : ""}${mode.summary}`,
            );
        }
    }
    return lines.join("\n");
}

/** The usage text, generated from the command table so it cannot drift
 *  from what the parser accepts. */
function usage(): string {
    const lines = ["Usage: scene-command <command> [argument] [options]", ""];
    for (const command of COMMANDS) lines.push(commandUsage(command));
    lines.push(
        "",
        "Backends: sdl_gpu|dawn|both in any case (gpu = sdl_gpu); artifact filenames use gpu|dawn.",
        "BBLITE_NATIVE_EXE points every measuring command at another executable.",
    );
    return lines.join("\n");
}

async function main(args: readonly string[]): Promise<void> {
    const [command, ...arguments_] = args;
    const find = (name: string): CommandSpec => {
        const found = COMMANDS.find((entry) => entry.name === name);
        if (found === undefined)
            throw new Error(`Unknown command '${name}'.\n\n${usage()}`);
        return found;
    };
    if (
        command === undefined ||
        command === "help" ||
        command === "--help" ||
        command === "-h"
    ) {
        const topic =
            command === "help" &&
            arguments_[0] !== "--help" &&
            arguments_[0] !== "-h"
                ? arguments_[0]
                : undefined;
        console.log(topic === undefined ? usage() : commandUsage(find(topic)));
        return;
    }
    const spec = find(command);
    if (hasHelpFlag(arguments_, commandFlags(spec))) {
        const activeMode = spec.modes?.find(
            (mode) =>
                mode.trigger !== undefined && arguments_.includes(mode.trigger),
        );
        console.log(commandUsage(spec, activeMode));
        return;
    }
    // Every `npm run scene` runs `npm run build` first, so any build started
    // while this one is working deletes the `dist/` it is executing from.
    // `tools/clean-dist.mjs` refuses to cross this lock; a read-only command
    // that returns at once does not hold it.
    if (spec.lock)
        holdDistLock([command, arguments_[0]].filter(Boolean).join(" "));
    let id: string | undefined;
    let rest = arguments_;
    if (spec.argument !== undefined) {
        id = arguments_[0];
        if (id === undefined || id.startsWith("--")) {
            throw new Error(
                `${command} needs ${spec.argument}.\n\n${commandUsage(spec)}`,
            );
        }
        rest = arguments_.slice(1);
    }
    // One strict parse per invocation, against the command's own spec.
    const parsed = parseFlags(rest, commandFlags(spec), command);
    if (parsed.flags.has("--gpu-debug")) enableGpuDebug();
    const adHoc = adHocSceneOptionsFrom(parsed);
    if (id === "all" && Object.keys(adHoc).length > 0)
        throw new Error(
            `${command}: --site-root and --public-dir apply to one ad-hoc source.`,
        );
    configureAdHocScenes(adHoc);
    switch (command) {
        case "doctor":
            runDoctor();
            return;
        case "setup":
            runDevelopmentSetup();
            return;
        case "list":
            if (parsed.flags.has("--json")) {
                console.log(JSON.stringify(scenes, null, 2));
            } else {
                for (const scene of scenes) {
                    console.log(
                        `${scene.id}\t${scene.name}\t${scene.source}\t${scene.buildDirectory}`,
                    );
                }
            }
            return;
        case "show":
            runShow(id!, parsed);
            return;
        case "status":
            if (!runStatus(id!, parsed)) process.exitCode = 1;
            return;
        case "compile":
            await withColdBuild(parsed, () => compile(id!));
            return;
        case "build":
            await withBuildOptions("build", parsed, () => build(id!));
            return;
        case "process":
            await withBuildOptions("process", parsed, () => processScene(id!));
            return;
        case "validate":
            await withBuildOptions("validate", parsed, () =>
                runValidate(id!, parsed),
            );
            return;
        case "clean":
            runClean({
                orphans: parsed.flags.has("--orphans"),
                all: parsed.flags.has("--all"),
                report: parsed.flags.has("--report"),
                dlls: parsed.flags.has("--dlls"),
                pch: parsed.flags.has("--pch"),
                artifacts: parsed.flags.has("--artifacts"),
                cacheDays: flagNumber(parsed, "--cache-days", "clean") ?? 30,
            });
            return;
        case "parity":
            await parity(id!, parityArgumentsFrom(parsed), rest);
            return;
        case "memory":
            runMemoryReport(
                id === "all" ? applicationScenes : [resolveScene(id!)],
                memoryArgumentsFrom(parsed),
            );
            return;
        case "capture":
            await runCapture(id!, parsed);
            return;
        case "diff":
            if (!(await runDiff(id!, parsed))) process.exitCode = 1;
            return;
        case "diagnose":
            if (!(await runDiagnose(id!, parsed))) process.exitCode = 1;
            return;
        case "check":
            if (!(await runDeclaredCheck(id!, parsed))) process.exitCode = 1;
            return;
        case "measure": {
            // The measure-the-PNG rule as a command: the non-background
            // bounding box, pixel count and per-channel means of any PNG,
            // native render or otherwise. Takes a path, not a scene id.
            const backgroundFlag = parsed.values.get("--background");
            const background =
                backgroundFlag === undefined
                    ? undefined
                    : parseRgbTriple(backgroundFlag, "--background", "measure");
            const imagePath = resolve(id!);
            if (!existsSync(imagePath)) {
                throw new Error(`measure: no image at ${imagePath}.`);
            }
            console.log(
                formatPngMeasurement(
                    imagePath,
                    measurePng(imagePath, background),
                ),
            );
            return;
        }
        case "probe":
            await runProbe(id!, parsed);
            return;
        case "neutrality":
            if (!runNeutralityReport(id!).neutral) process.exitCode = 1;
            return;
        case "emission": {
            const previous = parsed.values.get("--previous");
            if (previous === undefined)
                throw new Error("emission requires --previous <generated>.");
            for (const line of emissionReport(previous, id!)) console.log(line);
            return;
        }
        case "syntax":
            await withBuildOptions(command, parsed, () => runSyntax(id!));
            return;
        case "survey":
            await runSurvey(id!, parsed);
            return;
        default:
            throw new Error(`Unknown command '${command}'.\n\n${usage()}`);
    }
}

runMain(import.meta.url, main);
