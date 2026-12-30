import assert from "node:assert/strict";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { runCheck } from "../src/tooling/check-run.js";
import { getScene } from "../src/scene-registry.js";
import {
    measuredStampPath,
    measuredRunTimeout,
    runMeasured,
    spawnNativeMeasured,
} from "../src/tooling/native-run.js";

// The check driver's report and plugin dispatch, over an offline check
// (no phases) so no native run is spent; the native gate itself refuses
// a missing executable before composing anything.

test("Window trace parsing separates capture and replay progress from canvas sequences", async () => {
    const plugin = (await import(
        pathToFileURL(resolve("checks/plugins/support.mjs")).href
    )) as { windowSamples(log: string): unknown };
    assert.deepEqual(
        plugin.windowSamples(
            "window frame=0 now-ms=0\n" +
                "window frame=60 now-ms=1000 canvas=12:40@640x720[640,0,640,720] canvas=4:60@640x720[0,0,640,720] replay-next=36 capture-frame=39\n" +
                "window frame=120 now-ms=2000 canvas=4:120@1280x720 canvas=12:100@300x150\n",
        ),
        [
            {
                frame: 60,
                time: 1000,
                replayNext: 36,
                captureFrame: 39,
                canvases: [
                    {
                        id: 4,
                        sequence: 60,
                        width: 640,
                        height: 720,
                        rectangle: [0, 0, 640, 720],
                    },
                    {
                        id: 12,
                        sequence: 40,
                        width: 640,
                        height: 720,
                        rectangle: [640, 0, 640, 720],
                    },
                ],
            },
            {
                frame: 120,
                time: 2000,
                canvases: [
                    { id: 4, sequence: 120, width: 1280, height: 720 },
                    { id: 12, sequence: 100, width: 300, height: 150 },
                ],
            },
        ],
    );
});

test("runs an offline check's plugins and records the verdict in its report", async () => {
    const pluginDirectory = resolve("artifacts", "check-run-test");
    mkdirSync(pluginDirectory, { recursive: true });
    const passing = resolve(pluginDirectory, "passing.mjs");
    const failing = resolve(pluginDirectory, "failing.mjs");
    writeFileSync(
        passing,
        "export function check(context) { context.log('seen ' + context.options.label); return { details: { label: context.options.label } }; }\n",
    );
    writeFileSync(
        failing,
        "import assert from 'node:assert/strict'; export function check() { assert.equal(1, 2, 'one is not two'); }\n",
    );
    const checkId = "check-run-test";
    const outputDirectory = resolve("artifacts", "check", checkId);
    rmSync(outputDirectory, { recursive: true, force: true });
    try {
        const scene = getScene("scene1");
        const verdict = await runCheck({
            checkId,
            scene,
            spec: {
                scene: "scene1",
                phases: [],
                expect: [
                    {
                        kind: "plugin",
                        module: passing,
                        options: { label: "offline" },
                    },
                    { kind: "plugin", module: failing },
                    { kind: "viewport", phase: "*", equals: [1, 1] },
                ],
            },
            target: {
                output: scene.output,
                buildDirectory: scene.buildDirectory,
                executable: "missing.exe",
            },
        });
        assert.equal(verdict.ok, false);
        assert.deepEqual(
            verdict.results.map((entry) => entry.ok),
            [true, false, true],
        );
        assert.match(verdict.results[1]!.detail, /one is not two/);
        assert.match(verdict.results[2]!.detail, /skipped/);
        assert.ok(existsSync(verdict.reportPath));
        const report = JSON.parse(readFileSync(verdict.reportPath, "utf8")) as {
            tool: string;
            status: string;
            expectations: unknown[];
        };
        assert.equal(report.tool, "check");
        assert.equal(report.status, "failed");
        assert.equal(report.expectations.length, 3);
    } finally {
        rmSync(pluginDirectory, { recursive: true, force: true });
        rmSync(outputDirectory, { recursive: true, force: true });
    }
});

test("a measured run refuses a missing executable and names its stamp beside its outputs", () => {
    assert.throws(
        () =>
            runMeasured(resolve("artifacts", "no-such-bblite_native.exe"), {
                frame: 0,
            }),
        /Native executable not found/,
    );
    assert.equal(
        measuredStampPath({ screenshot: "out/shot.png" }),
        resolve("out/shot.png.build-stamp"),
    );
    assert.equal(
        measuredStampPath({ capture: "out/native.json" }),
        resolve("out/native.json.build-stamp"),
    );
    assert.equal(measuredStampPath({}), undefined);
});

test("captures have a startup backstop and explicit run bounds remain authoritative", () => {
    assert.equal(measuredRunTimeout({}), undefined);
    assert.equal(measuredRunTimeout({ screenshot: "shot.png" }), 300_000);
    assert.equal(measuredRunTimeout({ capture: "capture.json" }), 300_000);
    assert.equal(
        measuredRunTimeout({ screenshot: "shot.png", timeoutMs: 1234 }),
        1234,
    );
    assert.equal(
        measuredRunTimeout({ screenshot: "shot.png", timeoutMs: 0 }),
        0,
    );
    // A fake renderer that never finishes, killed at the caller's bound.
    const started = Date.now();
    assert.throws(
        () =>
            spawnNativeMeasured(
                process.execPath,
                {},
                {
                    arguments: ["-e", "setTimeout(() => {}, 60000)"],
                    timeoutMs: 1000,
                },
            ),
        /Native renderer did not complete: .*\(killed after 1000 ms\)/,
    );
    assert.ok(Date.now() - started < 30_000);
    // The timeout is based on requested outputs, not a renderer or scene name.
    assert.doesNotMatch(
        readFileSync("src/tooling/native-run.ts", "utf8"),
        /platform:window/,
    );
    assert.match(
        readFileSync("native/src/pal_window_realm.cpp", "utf8"),
        /WindowFrameClock compositor_clock\(cpu_profile,\s*capture_frame_count != 0 \|\|\s*frame_options\.frame_budget\(\) > 0\)/,
    );
});

test("a debug-layer run fails on what the layer reports", () => {
    const run = (lines: readonly string[], debug: "0" | "1") =>
        spawnNativeMeasured(
            process.execPath,
            { BBLITE_GPU_DEBUG: debug },
            {
                arguments: [
                    "-e",
                    `process.stderr.write(${JSON.stringify(lines.join("\n"))})`,
                ],
                captureStderr: true,
            },
        );
    const reported = [
        "ERROR: D3D12 ERROR: Resource 0x01AB is in the wrong state [ EXECUTION ERROR #538: X] [EXECUTION ERROR #538]",
        "ERROR: D3D12 ERROR: Resource 0x02CD is in the wrong state [ EXECUTION ERROR #538: X] [EXECUTION ERROR #538]",
        "WARN: D3D12 WARNING: A clear is slow. [EXECUTION WARNING #820]",
    ];
    assert.throws(
        () => run(reported, "1"),
        /reported 2 distinct message\(s\):\n2 x D3D12 ERROR: Resource 0x… is in the wrong state .*\n1 x D3D12 WARNING: A clear is slow\./,
    );
    assert.equal(run(reported, "0"), reported.join("\n"));
    const information = [
        "WARN: D3D12 WARNING: Created. [STATE_CREATION INFO #1]",
        "frame 1",
    ];
    assert.equal(run(information, "1"), information.join("\n"));
});
