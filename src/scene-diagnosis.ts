/**
 * The diagnosis commands: `capture`, `diff`, `probe` and `diagnose`.
 *
 * The instrumented capture, the render diff, the uniform decoder and the
 * compose report load on use: their chains pull playwright-core, typescript
 * and the pinned modules, which the other commands never reach.
 */
import {
    cpSync,
    existsSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
    type DifferentialReportSummary,
    type ParityReportSummary,
    parityOutputDirectory,
    runParityBackends,
} from "./parity-scene.js";
import {
    type ParsedFlags,
    AD_HOC_SOURCE_FLAGS,
    MEASURE_FLAGS,
    flagNumber,
    type CommandMode,
    selectMode,
} from "./tooling/flags.js";
import {
    backendFileToken,
    captureMetaPath,
    captureNativePaths,
    captureSeekBracketDirectory,
    defaultCaptureDirectory,
    measuredBackends,
    optionalBackend,
    parityReportPath,
    readCaptureMeta,
    resolveBackend,
    resolvePose,
    seekBracketPlan,
    type ScenePose,
} from "./tooling/artifacts.js";
import { writeReport } from "./tooling/reports.js";
import {
    resolveNativeExecutable,
    withEnvironment,
} from "./tooling/native-run.js";
import { formatPngMeasurement, measurePng } from "./tooling/png-measure.js";
import {
    nativeCaptureStaleness,
    runNativeCapture,
    type NativeCaptureResult,
} from "./capture-native.js";
import { compareImages } from "./parity.js";
import {
    resolveScene,
    scenes,
    type SceneDefinition,
} from "./scene-registry.js";

/**
 * The browser capture as evidence at `pose`: reused while it is current
 * (`browserCaptureStaleness`), recaptured when it is stale or `recapture`
 * forces it. The one reuse rule `diff` and `diff --uniforms` share.
 */
async function ensureBrowserCapture(
    idOrSource: string,
    scene: SceneDefinition,
    captureDirectory: string,
    pose: ScenePose,
    recapture: boolean,
): Promise<void> {
    const { browserCaptureStaleness, runInstrumentedCapture } =
        await import("./capture-instrumented.js");
    const reason = browserCaptureStaleness(scene, captureDirectory, {
        requireSeek: pose.seekSeconds ?? null,
    });
    if (!recapture && reason === undefined) return;
    if (!recapture && reason !== "missing") {
        console.log(`Browser capture ${reason}; recapturing.`);
    }
    await runInstrumentedCapture(idOrSource, {
        ...(pose.seekSeconds !== undefined
            ? { seekSeconds: pose.seekSeconds }
            : {}),
        outputDirectory: captureDirectory,
    });
}

interface RenderDiffOptions {
    backend?: string;
    captureDirectory?: string;
    seekSeconds?: number;
    recapture: boolean;
}

/**
 * Capture both sides of a scene and report every difference.
 *
 * The captures are taken unless they are already on disk, because the
 * common shape of an investigation is one capture and many readings of
 * it: re-rendering the browser page for every question would make the
 * loop slow enough that it stops being the first thing anyone reaches
 * for. `--recapture` forces both, which is what to use after any change
 * to the scene, the compiler or the native build.
 */
async function runRenderDiff(
    idOrSource: string,
    options: RenderDiffOptions,
): Promise<string[]> {
    const scene = resolveScene(idOrSource);
    const backend = resolveBackend(options.backend, "diff");
    const token = backendFileToken(backend);
    const captureDirectory = resolve(
        options.captureDirectory ?? defaultCaptureDirectory(scene.id),
    );
    // A capture on disk is only reusable when it was taken at this pose,
    // from the scene module as it stands — diffing across poses, or
    // against evidence from a scene source or pinned package that has
    // since moved, is the stale-evidence class this command exists to
    // prevent.
    const pose = resolvePose(scene, options.seekSeconds);
    await ensureBrowserCapture(
        idOrSource,
        scene,
        captureDirectory,
        pose,
        options.recapture,
    );
    // One shared spelling with the native-capture writer, so reader and
    // writer cannot drift.
    let nativeCapturePath = captureNativePaths(captureDirectory, token).capture;
    const nativeReason = nativeCaptureStaleness(
        scene,
        captureDirectory,
        token,
        pose.seekSeconds ?? null,
    );
    if (options.recapture || nativeReason !== undefined) {
        if (!options.recapture && nativeReason !== "missing") {
            console.log(`Native capture ${nativeReason}; recapturing.`);
        }
        const result = runNativeCapture(idOrSource, {
            backend,
            ...(options.seekSeconds !== undefined
                ? { seekSeconds: options.seekSeconds }
                : {}),
            outputDirectory: captureDirectory,
        });
        nativeCapturePath = result.capturePath;
    }
    const { buildRenderDiff, formatRenderDiff } =
        await import("./render-diff.js");
    const report = buildRenderDiff(
        scene.id,
        captureDirectory,
        nativeCapturePath,
        resolve(scene.output),
    );
    const reportPath = join(captureDirectory, `diff-${token}.json`);
    writeReport(
        reportPath,
        {
            tool: "diff",
            backend,
            generatedDirectory: resolve(scene.output),
        },
        report,
    );
    console.log(formatRenderDiff(report));
    console.log("");
    console.log(`Full report: ${reportPath}`);
    // A capture whose hooked render differed from the committed golden is
    // still self-consistent evidence for this browser-vs-native pairing,
    // but the reader deserves to know the golden moved out from under it.
    const meta = readCaptureMeta(captureMetaPath(captureDirectory));
    if (meta?.goldenIdentity === "differs") {
        console.warn(
            "Note: the browser capture DIFFERS from the committed golden — " +
                "the environment or pinned package moved since the golden was captured.",
        );
    }
    return report.findings;
}

/**
 * `scene -- diff <id> --uniforms`: decode the captured browser uniform
 * buffers by WGSL struct size, from a browser capture current at the pose
 * (the same reuse rule as the pairing).
 */
async function runUniforms(
    idOrSource: string,
    parsed: ParsedFlags,
): Promise<void> {
    const scene = resolveScene(idOrSource);
    const directory = resolve(
        parsed.values.get("--capture") ?? defaultCaptureDirectory(scene.id),
    );
    const sizes = parsed.values.get("--size");
    const module = parsed.values.get("--module");
    await ensureBrowserCapture(
        idOrSource,
        scene,
        directory,
        resolvePose(scene, flagNumber(parsed, "--seek", "diff")),
        parsed.flags.has("--recapture"),
    );
    const { decodeCapturedUniforms, formatDecodedUniforms } =
        await import("./capture-uniforms.js");
    const decoded = decodeCapturedUniforms(directory, {
        ...(sizes !== undefined
            ? {
                  sizes: sizes.split(",").map((value) => {
                      const numeric = Number(value);
                      if (!Number.isFinite(numeric)) {
                          // A NaN would filter every buffer out silently:
                          // the tool would answer "no buffers" to a
                          // mistyped size.
                          throw new Error(
                              `diff: --size must be comma-separated numbers (got '${value}').`,
                          );
                      }
                      return numeric;
                  }),
              }
            : {}),
        ...(module !== undefined ? { module } : {}),
    });
    console.log(formatDecodedUniforms(decoded));
}

/** The three readings of one capture directory `diff` offers. */
export const DIFF_MODES = [
    {
        name: "pair (default)",
        flags: {
            value: [...MEASURE_FLAGS.value, "--capture"],
            boolean: [...MEASURE_FLAGS.boolean, "--recapture"],
        },
        summary: "pair browser and native captures",
    },
    {
        name: "--uniforms",
        trigger: "--uniforms",
        flags: {
            value: [
                "--seek",
                ...AD_HOC_SOURCE_FLAGS,
                "--capture",
                "--size",
                "--module",
            ],
            boolean: ["--recapture", "--uniforms"],
        },
        summary: "decode browser uniform buffers by WGSL struct size",
    },
    {
        name: "--compose",
        trigger: "--compose",
        flags: {
            value: ["--seek", ...AD_HOC_SOURCE_FLAGS, "--capture"],
            boolean: ["--compose"],
        },
        summary:
            "compose glTF materials through the pin against captured fragments (all accepted)",
    },
] as const satisfies readonly CommandMode[];

/** `scene -- diff <id>`: whether the reading found nothing that fails it. */
export async function runDiff(
    idOrSource: string,
    parsed: ParsedFlags,
): Promise<boolean> {
    const mode = selectMode("diff", parsed, DIFF_MODES);
    const captureDirectory = parsed.values.get("--capture");
    if (idOrSource === "all") {
        if (mode !== "--compose")
            throw new Error("diff: 'all' applies to --compose only.");
        if (captureDirectory !== undefined)
            throw new Error(
                "diff: --capture names one scene's capture directory and does not compose with 'all'.",
            );
    }
    if (mode === "--uniforms") {
        await runUniforms(idOrSource, parsed);
        return true;
    }
    const backend = parsed.values.get("--backend");
    const seekSeconds = flagNumber(parsed, "--seek", "diff");
    const options = {
        ...(captureDirectory !== undefined ? { captureDirectory } : {}),
        ...(seekSeconds !== undefined ? { seekSeconds } : {}),
    };
    if (mode === "--compose") {
        const { runComposeReport } = await import("./scene-compose-report.js");
        const { gaps } = await runComposeReport(
            idOrSource,
            scenes,
            resolveScene,
            options,
        );
        return gaps === 0;
    }
    await runRenderDiff(idOrSource, {
        ...options,
        ...(backend !== undefined ? { backend } : {}),
        recapture: parsed.flags.has("--recapture"),
    });
    return true;
}

/**
 * `scene -- capture <id> --seek-bracket`: three browser captures — the
 * exact seek, one frame before, one frame after — and the MAD between the
 * exact frame and each neighbour, which is the scale of one frame of
 * motion. A residual is then judged against that scale instead of against
 * intuition.
 */
async function runSeekBracketCapture(
    idOrSource: string,
    explicitSeek: number | undefined,
    outputDirectory: string | undefined,
): Promise<void> {
    const scene = resolveScene(idOrSource);
    // One bracket step is one *display* frame — the scale a residual is
    // judged against — not a clip's own frame rate.
    const frameRate = 60;
    const plan = seekBracketPlan(
        resolvePose(scene, explicitSeek).seekSeconds,
        frameRate,
    );
    const captureDirectory = resolve(
        outputDirectory ?? defaultCaptureDirectory(scene.id),
    );
    const { runInstrumentedCapture } =
        await import("./capture-instrumented.js");
    // The exact-seek capture keeps its byte-identity check against the
    // committed golden when the golden holds that pose; the neighbours sit
    // one frame away from it by design, so `resolvePose` skips theirs.
    await runInstrumentedCapture(idOrSource, {
        seekSeconds: plan.seekSeconds,
        outputDirectory: captureDirectory,
    });
    const brackets = [
        {
            label: "-1 frame",
            seekSeconds: plan.minus,
            directory: captureSeekBracketDirectory(captureDirectory, -1),
        },
        {
            label: "+1 frame",
            seekSeconds: plan.plus,
            directory: captureSeekBracketDirectory(captureDirectory, 1),
        },
    ];
    const measured: Array<{
        label: string;
        seekSeconds: number;
        directory: string;
        madVsExact: number;
        maxDiff: number;
    }> = [];
    for (const bracket of brackets) {
        await runInstrumentedCapture(idOrSource, {
            seekSeconds: bracket.seekSeconds,
            outputDirectory: bracket.directory,
        });
        const delta = compareImages(
            join(bracket.directory, "screenshot.png"),
            join(captureDirectory, "screenshot.png"),
        );
        measured.push({
            ...bracket,
            madVsExact: delta.mad,
            maxDiff: delta.maxDiff,
        });
    }
    const reportPath = join(captureDirectory, "seek-bracket.json");
    writeReport(
        reportPath,
        { tool: "seek-bracket" },
        {
            scene: scene.id,
            seekSeconds: plan.seekSeconds,
            frameRate,
            frameStep: plan.frameStep,
            brackets: measured,
        },
    );
    const mads = measured.map((entry) => entry.madVsExact);
    console.log("");
    console.log(
        `Seek bracket: ${scene.id} at ${plan.seekSeconds}s, one frame = ` +
            `${plan.frameStep.toFixed(6)}s (${frameRate} fps)`,
    );
    for (const entry of measured) {
        console.log(
            `  ${entry.label} (${entry.seekSeconds.toFixed(6)}s): ` +
                `MAD vs exact ${entry.madVsExact.toFixed(3)}, max ${entry.maxDiff} — ${entry.directory}`,
        );
    }
    console.log(
        `One frame of motion moves this scene by MAD ` +
            `${Math.min(...mads).toFixed(3)}-${Math.max(...mads).toFixed(3)}; ` +
            "judge a residual against that scale (docs/debugging.md#the-ladder).",
    );
    console.log(`Report: ${reportPath}`);
}

/**
 * `scene -- probe <id>`: the single-shader-arm probe.
 *
 * The build deploys every generated shader beside the executable in
 * `<build>/shaders/`, and the Dawn backend compiles the deployed
 * `.native.wgsl` at startup — so one term of one arm can be neutralized
 * there and measured with no rebuild. The command renders the native
 * frame twice through the existing capture entry point: once against the
 * deployed payload as built, once with the named term substituted (or
 * the whole file replaced), and prints both `scene -- measure`
 * measurements plus the MAD between the two frames — the neutralized
 * term's exact contribution at this pose. The deployed directory is
 * copied aside before the edit and restored afterward, unconditionally:
 * the probe is an ephemeral measurement, and what it finds flows back
 * into generation, never into a hand-edited shader.
 *
 * Dawn-only by construction: SDL_GPU consumes the target-selected offline
 * artifact beside the WGSL, which only `src/compile-shaders.ts` refreshes,
 * so an SDL_GPU run would measure the unedited compiled artifacts.
 */
export async function runProbe(
    idOrSource: string,
    parsed: ParsedFlags,
): Promise<void> {
    const scene = resolveScene(idOrSource);
    const shader = parsed.values.get("--wgsl");
    if (shader === undefined) {
        throw new Error(
            "probe: --wgsl names the deployed shader to probe " +
                "(a *.native.wgsl file in the scene's build shaders directory, " +
                "with or without the suffix).",
        );
    }
    const term = parsed.values.get("--term");
    const replacement = parsed.values.get("--with");
    const replaceFile = parsed.values.get("--replace-file");
    if ((term === undefined) === (replaceFile === undefined)) {
        throw new Error(
            "probe: pass exactly one of --term <text> --with <replacement> " +
                "(literal substitution inside the shader) or --replace-file <path> " +
                "(the whole file's content).",
        );
    }
    if (term !== undefined && replacement === undefined) {
        throw new Error(
            "probe: --term requires --with <replacement>; there is no " +
                "safe default neutralization, and a guessed one measures a " +
                "different experiment than the one named.",
        );
    }
    if (term === undefined && replacement !== undefined) {
        throw new Error("probe: --with rides --term.");
    }
    const seek = flagNumber(parsed, "--seek", "probe");

    const executable = resolveNativeExecutable(undefined, scene.buildDirectory);
    const deployedDirectory = join(dirname(executable), "shaders");
    if (!existsSync(deployedDirectory)) {
        throw new Error(
            `No deployed shaders at ${deployedDirectory}. Run 'scene -- process ${scene.id}' first.`,
        );
    }
    // Resolve the shader, accepting the base name or the file name; a miss
    // names the deployed set, because the probe's first failure mode is a
    // guessed spelling.
    const deployedShaders = readdirSync(deployedDirectory).filter((name) =>
        name.endsWith(".native.wgsl"),
    );
    const fileName = deployedShaders.includes(shader)
        ? shader
        : deployedShaders.includes(`${shader}.native.wgsl`)
          ? `${shader}.native.wgsl`
          : undefined;
    if (fileName === undefined) {
        throw new Error(
            `probe: no deployed shader '${shader}' in ${deployedDirectory}. ` +
                `Deployed: ${deployedShaders
                    .map((name) => name.replace(/\.native\.wgsl$/, ""))
                    .join(", ")}.`,
        );
    }
    const shaderPath = join(deployedDirectory, fileName);
    // The edit, computed before any capture is spent on it: a term that
    // appears nowhere is a mistyped experiment, not a measurement.
    const original = readFileSync(shaderPath, "utf8");
    let edited: string;
    let occurrences: number | undefined;
    if (term !== undefined) {
        occurrences = original.split(term).length - 1;
        if (occurrences === 0) {
            throw new Error(`probe: '${term}' appears nowhere in ${fileName}.`);
        }
        edited = original.split(term).join(replacement);
    } else {
        const source = resolve(replaceFile!);
        if (!existsSync(source)) {
            throw new Error(`probe: no replacement file at ${source}.`);
        }
        edited = readFileSync(source, "utf8");
    }
    const backupDirectory = `${deployedDirectory}.probe-backup`;
    if (existsSync(backupDirectory)) {
        throw new Error(
            `probe: ${backupDirectory} already exists — a previous probe ` +
                `did not restore. Inspect it, move it back over ${deployedDirectory} ` +
                "(or delete it if the deployed directory is intact), then retry.",
        );
    }
    const probeDirectory = resolve(defaultCaptureDirectory(scene.id), "probe");
    const experiment =
        term !== undefined
            ? `'${term}' -> '${replacement}' (${occurrences} occurrence(s))`
            : `whole file from ${resolve(replaceFile!)}`;
    console.log(
        `Probe: ${scene.id} / ${fileName} — ${experiment}, backend dawn`,
    );
    // The before run measures the deployed payload as built — and, running
    // without the shader-dir override, still refuses a payload that is
    // stale against the generated tree, which anchors that the probe
    // starts from a clean deployment.
    const before = runNativeCapture(idOrSource, {
        backend: "dawn",
        executable,
        ...(seek !== undefined ? { seekSeconds: seek } : {}),
        outputDirectory: join(probeDirectory, "before"),
    });
    // Copy the deployed directory aside, neutralize in place, and restore
    // unconditionally — the manual recipe's exact shape.
    cpSync(deployedDirectory, backupDirectory, { recursive: true });
    let after: NativeCaptureResult;
    try {
        writeFileSync(shaderPath, edited);
        // The deliberate edit would (rightly) fail the deployed-payload
        // staleness check. Naming the deployed directory as the explicit
        // shader dir routes the runtime to the same files while telling
        // that check this run's shader payload is chosen on purpose; the
        // executable's build-stamp identity check still runs.
        after = await withEnvironment(
            "BBLITE_GPU_SHADER_DIR",
            resolve(deployedDirectory),
            async () =>
                runNativeCapture(idOrSource, {
                    backend: "dawn",
                    executable,
                    ...(seek !== undefined ? { seekSeconds: seek } : {}),
                    outputDirectory: join(probeDirectory, "after"),
                }),
        );
    } finally {
        rmSync(deployedDirectory, { recursive: true, force: true });
        renameSync(backupDirectory, deployedDirectory);
        console.log(`Deployed shaders restored: ${deployedDirectory}`);
    }
    const beforeMeasurement = measurePng(before.screenshotPath);
    const afterMeasurement = measurePng(after.screenshotPath);
    const delta = compareImages(after.screenshotPath, before.screenshotPath);
    // The golden holds the registry pose. A probe seeked anywhere else
    // would print golden MADs comparing two different poses, so those
    // columns are suppressed and say why.
    const pose = resolvePose(scene, seek);
    const goldenPath = scene.parity
        ? resolve(scene.parity.reference.path)
        : undefined;
    const golden =
        pose.golden && goldenPath !== undefined && existsSync(goldenPath)
            ? {
                  path: goldenPath,
                  before: compareImages(before.screenshotPath, goldenPath),
                  after: compareImages(after.screenshotPath, goldenPath),
              }
            : undefined;
    console.log("");
    console.log("Before (deployed payload as built):");
    console.log(formatPngMeasurement(before.screenshotPath, beforeMeasurement));
    console.log("");
    console.log("After (term neutralized):");
    console.log(formatPngMeasurement(after.screenshotPath, afterMeasurement));
    console.log("");
    console.log(
        `After vs before: MAD ${delta.mad.toFixed(3)}, max ${delta.maxDiff} — ` +
            "the neutralized term's exact contribution at this pose.",
    );
    if (golden) {
        console.log(
            `Against the golden (${scene.parity!.reference.path}): ` +
                `before MAD ${golden.before.mad.toFixed(3)}, ` +
                `after MAD ${golden.after.mad.toFixed(3)} — ` +
                "a residual the neutralization removes belongs to this arm.",
        );
    } else if (!pose.golden) {
        console.log(
            `Seeked pose (--seek ${seek}): golden columns suppressed — ` +
                "the golden holds the registry pose, so a cross-pose " +
                "comparison measures nothing. The after-vs-before MAD above " +
                "is the probe's answer at this pose.",
        );
    }
    const reportPath = join(probeDirectory, "probe.json");
    writeReport(
        reportPath,
        {
            tool: "probe",
            backend: "dawn",
            generatedDirectory: resolve(scene.output),
        },
        {
            scene: scene.id,
            shader: fileName,
            mode: term !== undefined ? "term" : "replace-file",
            ...(term !== undefined
                ? { term, replacement, occurrences }
                : { replaceFile: resolve(replaceFile!) }),
            seekSeconds: pose.seekSeconds ?? null,
            before: {
                screenshot: before.screenshotPath,
                measurement: beforeMeasurement,
            },
            after: {
                screenshot: after.screenshotPath,
                measurement: afterMeasurement,
            },
            afterVsBefore: { mad: delta.mad, maxDiff: delta.maxDiff },
            ...(pose.golden
                ? {}
                : { goldenSuppressed: "seeked pose - not comparable" }),
            ...(golden
                ? {
                      golden: {
                          path: golden.path,
                          before: {
                              mad: golden.before.mad,
                              maxDiff: golden.before.maxDiff,
                          },
                          after: {
                              mad: golden.after.mad,
                              maxDiff: golden.after.maxDiff,
                          },
                      },
                  }
                : {}),
        },
    );
    console.log(`Report: ${reportPath}`);
}

/**
 * `scene -- diagnose <id>`: the diagnosis ladder as one command.
 *
 * `validate` chains the validation stages; this chains the diagnosis
 * steps — the parity gate on every measured backend with the backend
 * differential, the capture pairing (`diff`) and the fragment composition
 * (`diff --compose`) — through the existing entry points, and prints one
 * summary block with each step's verdict in ladder order. A failed step
 * does not stop the later ones: the point of a diagnosis is to see where
 * the ladder breaks, and every step below a failure is more evidence, not
 * less.
 *
 * `--backend` narrows the parity step to one backend and rides into
 * `diff`; `--seek` rides into all three, and parity at a pose the golden
 * does not hold measures against a browser capture at that pose.
 */
export async function runDiagnose(
    idOrSource: string,
    parsed: ParsedFlags,
): Promise<boolean> {
    const scene = resolveScene(idOrSource);
    if (!scene.parity) {
        throw new Error(`Scene '${scene.id}' has no parity definition.`);
    }
    const parityDefinition = scene.parity;
    const backend = optionalBackend(parsed, "diagnose");
    const seek = flagNumber(parsed, "--seek", "diagnose");
    const pose = resolvePose(scene, seek);
    const backends = measuredBackends(backend, "diagnose");
    const steps: Array<{ name: string; verdict: string; ok: boolean }> = [];
    const heading = (name: string): void => {
        console.log("");
        console.log(`=== diagnose: ${name} ===`);
    };

    // The decisive differential (or a single-backend parity): backend
    // agreement to one LSB puts a divergence on the CPU side.
    const parityName = `parity (${backends.join(", ")})`;
    heading(parityName);
    try {
        await runParityBackends(scene, backends, {
            ...(seek !== undefined ? { seekSeconds: seek } : {}),
            attribute: false,
            recaptureReference: false,
            noFail: false,
        });
        steps.push({
            name: parityName,
            verdict: `ok${parityVerdict(
                parityOutputDirectory(
                    { ...scene, parity: parityDefinition },
                    pose,
                ),
                backends,
            )}`,
            ok: true,
        });
    } catch (error) {
        steps.push({
            name: parityName,
            verdict: `FAILED: ${(error as Error).message}`,
            ok: false,
        });
    }

    // The capture pairing, which recaptures stale evidence on its own and
    // reports value/draw/shader findings worst-first.
    heading("diff");
    try {
        const findings = await runRenderDiff(idOrSource, {
            ...(backend !== undefined ? { backend } : {}),
            ...(seek !== undefined ? { seekSeconds: seek } : {}),
            recapture: false,
        });
        steps.push({
            name: "diff",
            verdict:
                findings.length === 0
                    ? "ok — no findings"
                    : `${findings.length} finding(s); first: ${findings[0]}`,
            ok: findings.length === 0,
        });
    } catch (error) {
        steps.push({
            name: "diff",
            verdict: `FAILED: ${(error as Error).message}`,
            ok: false,
        });
    }

    // The fragment composition against the capture diff just ensured is
    // fresh (same directory, same pose).
    heading("diff --compose");
    try {
        const { runComposeReport } = await import("./scene-compose-report.js");
        const compose = await runComposeReport(
            idOrSource,
            scenes,
            resolveScene,
            {
                ...(seek !== undefined ? { seekSeconds: seek } : {}),
            },
        );
        steps.push({
            name: "diff --compose",
            verdict:
                compose.gaps === 0
                    ? "ok — every material composes to a captured fragment"
                    : `${compose.gaps} GAP(s) — a composed fragment matches no captured one`,
            ok: compose.gaps === 0,
        });
    } catch (error) {
        steps.push({
            name: "diff --compose",
            verdict: `FAILED: ${(error as Error).message}`,
            ok: false,
        });
    }

    console.log("");
    console.log(
        `diagnose: ${scene.id}` +
            (backend !== undefined ? ` (backend ${backend})` : "") +
            (seek !== undefined ? ` (seek ${seek}s)` : ""),
    );
    for (const step of steps) {
        console.log(`  ${step.name}: ${step.verdict}`);
    }
    const ok = steps.every((step) => step.ok);
    if (ok) {
        console.log(
            "  every step is clean at this pose; a remaining residual is " +
                "below these instruments (docs/debugging.md#the-ladder).",
        );
    }
    return ok;
}

/** The parity step's numbers for the diagnose summary, from the reports
 *  the step itself just wrote; empty when they cannot be read. */
function parityVerdict(
    outputDirectory: string,
    backends: ReturnType<typeof measuredBackends>,
): string {
    try {
        if (backends.length === 2) {
            const report = JSON.parse(
                readFileSync(
                    parityReportPath(outputDirectory, "differential"),
                    "utf8",
                ),
            ) as DifferentialReportSummary;
            return (
                ` — golden vs SDL_GPU ${report.goldenVersusSdlGpu.fullMad.toFixed(3)}, ` +
                `vs Dawn ${report.goldenVersusDawn.fullMad.toFixed(3)}, ` +
                `backends vs each other ${report.sdlGpuVersusDawn.mad.toFixed(3)}`
            );
        }
        const report = JSON.parse(
            readFileSync(
                parityReportPath(
                    outputDirectory,
                    backendFileToken(backends[0]),
                ),
                "utf8",
            ),
        ) as ParityReportSummary;
        return ` — full MAD ${report.full.mad.toFixed(3)}, region ${report.region.mad.toFixed(3)}`;
    } catch {
        return "";
    }
}

const CAPTURE_ALIAS = { "--out": "--capture" } as const;

export const CAPTURE_MODES = [
    {
        name: "browser (default)",
        flags: {
            value: [
                "--seek",
                ...AD_HOC_SOURCE_FLAGS,
                "--skip-draw",
                "--capture",
            ],
            alias: CAPTURE_ALIAS,
        },
        summary: "instrumented browser capture",
    },
    {
        name: "--native",
        trigger: "--native",
        flags: {
            value: [...MEASURE_FLAGS.value, "--capture"],
            boolean: [...MEASURE_FLAGS.boolean, "--native"],
            alias: CAPTURE_ALIAS,
        },
        summary: "native render capture for diff pairing",
    },
    {
        name: "--seek-bracket",
        trigger: "--seek-bracket",
        flags: {
            value: ["--seek", ...AD_HOC_SOURCE_FLAGS, "--capture"],
            boolean: ["--seek-bracket"],
            alias: CAPTURE_ALIAS,
        },
        summary: "exact seek plus -1/+1 display-frame motion bracket",
    },
] as const satisfies readonly CommandMode[];

/**
 * `scene -- capture <id>`: the instrumented browser capture, the ±1-frame
 * bracket, or the native render capture (`--native`), which asks our
 * renderer what the browser hooks ask of Babylon Lite's and lands in the
 * same directory for `diff` to pair.
 */
export async function runCapture(
    idOrSource: string,
    parsed: ParsedFlags,
): Promise<void> {
    const mode = selectMode("capture", parsed, CAPTURE_MODES);
    const seek = flagNumber(parsed, "--seek", "capture");
    const skipDraw = flagNumber(parsed, "--skip-draw", "capture");
    const output = parsed.values.get("--capture");
    if (mode === "--seek-bracket") {
        await runSeekBracketCapture(idOrSource, seek, output);
        return;
    }
    const options = {
        ...(seek !== undefined ? { seekSeconds: seek } : {}),
        ...(output !== undefined ? { outputDirectory: output } : {}),
    };
    if (mode === "--native") {
        const result = runNativeCapture(idOrSource, {
            backend: resolveBackend(parsed.values.get("--backend"), "capture"),
            ...options,
        });
        console.log(
            `Native ${result.backend} capture written to ${result.capturePath}`,
        );
        return;
    }
    const { runInstrumentedCapture } =
        await import("./capture-instrumented.js");
    await runInstrumentedCapture(idOrSource, {
        ...options,
        ...(skipDraw !== undefined ? { skipDrawIndexCount: skipDraw } : {}),
    });
}
