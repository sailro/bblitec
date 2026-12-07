import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import {
    androidCaptureSettings,
    verifyAndroidNativeRun,
} from "../dist/src/android-capture.js";
import { holdDistLock } from "../dist/src/dist-lock.js";
import { resolveScene } from "../dist/src/scene-registry.js";
import { parseBackendName } from "../dist/src/tooling/backends.js";
import {
    hasHelpFlag,
    parseFlags,
    usageFromSpec,
} from "../dist/src/tooling/flags.js";
import { writeReport } from "../dist/src/tooling/reports.js";

/** @type {import("../src/tooling/flags.js").FlagSpec} */
const FLAGS = {
    value: [
        "--adb",
        "--device",
        "--output",
        "--apk",
        "--scene",
        "--backend",
        "--app",
    ],
    boolean: ["--canvas-only", "--render-state"],
};
const USAGE = `Usage: node tools/android-smoke.mjs ${usageFromSpec(FLAGS)}`;

const rawArgs = process.argv.slice(2);
if (hasHelpFlag(rawArgs, FLAGS)) {
    console.log(USAGE);
    process.exit(0);
}
const parsed = parseFlags(rawArgs, FLAGS, "android-smoke");
const adbPath = parsed.values.get("--adb");
const outputDir = parsed.values.get("--output");
const apk = parsed.values.get("--apk");
if (!adbPath || !outputDir || !apk)
    throw new Error("Use --adb, --output, --apk and optionally --device.");
holdDistLock("android-smoke");
const deviceSerial = parsed.values.get("--device");
const sceneId = parsed.values.get("--scene");
const renderState = parsed.flags.has("--render-state");
const backend = parseBackendName(
    parsed.values.get("--backend") ?? "sdl_gpu",
    "--backend",
    false,
);
const output = resolve(outputDir);
mkdirSync(output, { recursive: true });
const selector = deviceSerial ? ["-s", deviceSerial] : [];
/** @param {string[]} args */
const adb = (...args) =>
    execFileSync(adbPath, [...selector, ...args], {
        timeout: 15000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
    });
const runId = randomUUID();
const app = parsed.values.get("--app") ?? "org.bblite.prototype";
if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(app))
    throw new Error("Invalid application ID.");
const { captureEnvironment, captureFrame } = androidCaptureSettings(
    sceneId ? resolveScene(sceneId) : undefined,
    { canvasOnly: parsed.flags.has("--canvas-only"), backend },
);
/**
 * @type {{
 *     runId: string,
 *     apkSha256: string,
 *     device: string,
 *     model: string,
 *     api: string,
 *     backend: string,
 *     passed: boolean,
 *     scene?: string,
 *     captureFrame?: string,
 *     captureEnvironment?: Record<string, string>,
 *     width?: number,
 *     height?: number,
 *     rendererFrame?: number,
 *     error?: string,
 * }}
 */
const receipt = {
    runId,
    apkSha256: createHash("sha256").update(readFileSync(apk)).digest("hex"),
    device: adb("get-serialno").toString().trim(),
    model: adb("shell", "getprop", "ro.product.model").toString().trim(),
    api: adb("shell", "getprop", "ro.build.version.sdk").toString().trim(),
    backend,
    passed: false,
    ...(sceneId ? { scene: sceneId, captureFrame, captureEnvironment } : {}),
};
try {
    adb("shell", "am", "force-stop", app);
    adb(
        "shell",
        "run-as",
        app,
        "rm",
        "-f",
        "files/capture.png",
        "files/render.json",
    );
    let log = "";
    /** @type {string[]} */
    const logChunks = [];
    let logLength = 0;
    let markerTail = "";
    const exitMarker = new RegExp(`Native exit: -?\\d+ run=${runId}(?:\\s|$)`);
    /** @param {string} text */
    function appendLog(text) {
        logChunks.push(text);
        logLength += text.length;
        while (logLength > 16 * 1024 * 1024 && logChunks.length > 1)
            logLength -= logChunks.shift()?.length ?? 0;
    }
    const logger = spawn(
        adbPath,
        [...selector, "logcat", "-s", "bblite:I", "SDL:E", "AndroidRuntime:E"],
        { windowsHide: true },
    );
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    try {
        /** @type {Promise<void>} */
        const finished = new Promise((resolve) => {
            timer = setTimeout(resolve, 90000);
            logger.on("error", (error) => {
                appendLog(error.message);
                resolve();
            });
            logger.on("exit", () => resolve());
            logger.stdout.on("data", (chunk) => {
                const text = chunk.toString();
                appendLog(text);
                const recent = markerTail + text;
                if (exitMarker.test(recent)) resolve();
                markerTail = recent.slice(-(runId.length + 40));
            });
            logger.stderr.on("data", (chunk) => appendLog(chunk.toString()));
        });
        // The native exit marker owns completion, even if the activity exits before its first presentation.
        adb(
            "shell",
            "am",
            "start",
            "-n",
            `${app}/org.bblite.prototype.MainActivity`,
            "--es",
            "BBLITE_RUN_ID",
            runId,
            "--es",
            "captureFrame",
            captureFrame,
            ...Object.entries(captureEnvironment).flatMap(([key, value]) => [
                "--es",
                key,
                value,
            ]),
            "--ez",
            "capture",
            "true",
            ...(renderState ? ["--ez", "renderState", "true"] : []),
        );
        await finished;
    } finally {
        clearTimeout(timer);
        logger.kill();
        log = logChunks.join("");
        writeFileSync(join(output, "logcat.txt"), log);
    }
    verifyAndroidNativeRun(log, runId, backend);
    const bytes = adb("exec-out", "run-as", app, "cat", "files/capture.png");
    const png = PNG.sync.read(bytes);
    writeFileSync(join(output, "capture.png"), bytes);
    if (renderState) {
        const capture = adb(
            "exec-out",
            "run-as",
            app,
            "cat",
            "files/render.json",
        );
        writeFileSync(join(output, "render.json"), capture);
        /** @type {unknown} */
        const state = JSON.parse(capture.toString("utf8"));
        if (
            !state ||
            typeof state !== "object" ||
            !("frame" in state) ||
            typeof state.frame !== "number" ||
            !Number.isSafeInteger(state.frame) ||
            state.frame < 0
        )
            throw new Error(
                "The native render capture has no valid renderer frame.",
            );
        receipt.rendererFrame = state.frame;
        const expected = Number(captureFrame);
        if (state.frame !== expected)
            throw new Error(
                `Renderer frame ${state.frame} differs from requested frame ${expected}.`,
            );
    }
    Object.assign(receipt, {
        passed: true,
        width: png.width,
        height: png.height,
    });
    console.log(
        `Android ${backend} smoke passed on ${receipt.model}: ${png.width}x${png.height}. ${output}`,
    );
} catch (error) {
    receipt.error = error instanceof Error ? error.message : String(error);
    throw error;
} finally {
    writeReport(
        join(output, "report.json"),
        { tool: "android-smoke", backend },
        receipt,
    );
    adb("shell", "am", "force-stop", app);
}
