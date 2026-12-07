import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { parseParityArguments } from "../src/parity-scene.js";
import {
    isOwnedBuildTree,
    strayDistDirectories,
    supersededVcpkgInstalls,
} from "../src/scene-command.js";
import {
    flagNumber,
    flagsOutsideSpec,
    hasHelpFlag,
    mergeFlagSpecs,
    parseFlags,
    usageFromSpec,
} from "../src/tooling/flags.js";
import {
    backendFileToken,
    canonicalBackend,
    measuredBackends,
    resolveBackend,
    resolvePose,
} from "../src/tooling/artifacts.js";
import { parseBackendName } from "../src/tooling/backends.js";

// The strict parser every scene subcommand shares. These are the
// behaviors that were each a silent failure before it existed: an
// unknown flag ran the tool with defaults, a mode dropped its
// companions, and the same backend had two artifact spellings.

test("parses value flags, boolean flags, aliases and positionals", () => {
    const parsed = parseFlags(
        ["scene33", "--backend", "dawn", "--recapture", "--out", "somewhere"],
        {
            value: ["--backend", "--capture"],
            boolean: ["--recapture"],
            alias: { "--out": "--capture" },
            positionals: 1,
        },
        "diff",
    );
    assert.deepEqual(parsed.positionals, ["scene33"]);
    assert.equal(parsed.values.get("--backend"), "dawn");
    // The alias lands under its canonical name.
    assert.equal(parsed.values.get("--capture"), "somewhere");
    assert.ok(parsed.flags.has("--recapture"));
});

test("rejects an unknown flag, naming the valid set", () => {
    // `diff --recapture-reference` — the typo the twin names invite —
    // was a silent no-op before the strict parser.
    assert.throws(
        () =>
            parseFlags(
                ["--recapture-reference"],
                { boolean: ["--recapture"], value: ["--backend"] },
                "diff",
            ),
        /Unknown diff argument '--recapture-reference'.*--backend.*--recapture/,
    );
});

test("rejects a value flag with no value and an extra positional", () => {
    assert.throws(
        () => parseFlags(["--seek"], { value: ["--seek"] }, "capture"),
        /--seek requires a value/,
    );
    assert.throws(
        () => parseFlags(["stray"], {}, "neutrality"),
        /Unexpected neutrality argument 'stray'/,
    );
});

test("flagNumber rejects a value that does not parse", () => {
    const parsed = parseFlags(
        ["--seek", "oops"],
        { value: ["--seek"] },
        "capture",
    );
    assert.throws(
        () => flagNumber(parsed, "--seek", "capture"),
        /--seek must be a number \(got 'oops'\)/,
    );
    assert.equal(
        flagNumber(
            parseFlags(["--seek", "2.5"], { value: ["--seek"] }, "capture"),
            "--seek",
            "capture",
        ),
        2.5,
    );
});

test("parses backend names case-insensitively, accepting 'gpu' for sdl_gpu", () => {
    assert.equal(canonicalBackend("gpu", "capture"), "sdl_gpu");
    assert.equal(canonicalBackend("SDL_GPU", "capture"), "sdl_gpu");
    assert.equal(canonicalBackend("sdl-gpu", "capture"), "sdl_gpu");
    assert.equal(canonicalBackend("Dawn", "capture"), "dawn");
    assert.throws(
        () => canonicalBackend("vulkan", "capture"),
        /capture: --backend must be sdl_gpu\|dawn \(got 'vulkan'\)/,
    );
    assert.throws(
        () => canonicalBackend("both", "capture"),
        /--backend must be sdl_gpu\|dawn \(got 'both'\)/,
    );
    assert.equal(parseBackendName("BOTH", "build: --backend", true), "both");
    assert.throws(
        () => parseBackendName("all", "build: --backend", true),
        /build: --backend must be sdl_gpu\|dawn\|both \(got 'all'\)/,
    );
});

test("spells sdl_gpu as 'gpu' in artifact filenames", () => {
    // One token per backend across parity, capture, diff and geometry:
    // `gpu` stays the SDL_GPU filename token for continuity with the
    // parity artifacts, while `--backend` values stay sdl_gpu|dawn.
    assert.equal(backendFileToken("sdl_gpu"), "gpu");
    assert.equal(backendFileToken("dawn"), "dawn");
});

/** Run `body` with the backend variables set as given, restoring them. */
function withBackendEnvironment(
    values: { gpu?: string; compiled?: string },
    body: () => void,
): void {
    const previous = {
        gpu: process.env.BBLITE_GPU_BACKEND,
        compiled: process.env.BBLITE_BACKEND,
    };
    const apply = (name: string, value: string | undefined): void => {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    };
    try {
        apply("BBLITE_GPU_BACKEND", values.gpu);
        apply("BBLITE_BACKEND", values.compiled);
        body();
    } finally {
        apply("BBLITE_GPU_BACKEND", previous.gpu);
        apply("BBLITE_BACKEND", previous.compiled);
    }
}

test("resolves the backend from the flag, the ambient variable, then the default", () => {
    withBackendEnvironment({}, () => {
        assert.equal(resolveBackend(undefined, "diff"), "sdl_gpu");
    });
    withBackendEnvironment({ compiled: "DAWN" }, () => {
        assert.equal(resolveBackend(undefined, "diff"), "dawn");
    });
    withBackendEnvironment({ gpu: "dawn" }, () => {
        // The ambient variable is the fallback — the case that used to
        // silently measure sdl_gpu under BBLITE_GPU_BACKEND=dawn.
        assert.equal(resolveBackend(undefined, "diff"), "dawn");
        // An explicit flag wins over the ambient variable.
        assert.equal(resolveBackend("sdl_gpu", "diff"), "sdl_gpu");
        assert.equal(resolveBackend("gpu", "diff"), "sdl_gpu");
    });
    // Empty means unset, as it does natively.
    withBackendEnvironment({ gpu: "" }, () => {
        assert.equal(resolveBackend(undefined, "diff"), "sdl_gpu");
    });
});

test("refuses an ambient BBLITE_GPU_BACKEND the native runtime would reject", () => {
    // The executable accepts exactly sdl_gpu or dawn; coercing any other
    // value to sdl_gpu measured a backend nobody asked for.
    for (const value of ["Dawn", "vulkan", "gpu"]) {
        withBackendEnvironment({ gpu: value }, () => {
            assert.throws(
                () => resolveBackend(undefined, "diff"),
                new RegExp(
                    `BBLITE_GPU_BACKEND must be sdl_gpu or dawn \\(got '${value}'\\)`,
                ),
            );
            assert.throws(() => measuredBackends(undefined, "parity"));
        });
    }
});

test("measures the explicit selection, else the ambient one, else every compiled backend", () => {
    withBackendEnvironment({ compiled: "BOTH" }, () => {
        assert.deepEqual(measuredBackends(undefined, "parity"), [
            "sdl_gpu",
            "dawn",
        ]);
        assert.deepEqual(measuredBackends("dawn", "parity"), ["dawn"]);
        assert.deepEqual(measuredBackends("both", "parity"), [
            "sdl_gpu",
            "dawn",
        ]);
    });
    withBackendEnvironment({ compiled: "sdl_gpu" }, () => {
        assert.deepEqual(measuredBackends(undefined, "parity"), ["sdl_gpu"]);
    });
    withBackendEnvironment({ compiled: "BOTH", gpu: "dawn" }, () => {
        assert.deepEqual(measuredBackends(undefined, "parity"), ["dawn"]);
    });
});

test("resolves one pose rule for every seek site", () => {
    const seeked = { parity: { referenceTimeSeconds: 1.5 } };
    assert.deepEqual(resolvePose(seeked, undefined), {
        seekSeconds: 1.5,
        golden: true,
    });
    // An explicit seek equal to the registry's is the standard measurement.
    assert.deepEqual(resolvePose(seeked, 1.5), {
        seekSeconds: 1.5,
        golden: true,
    });
    assert.deepEqual(resolvePose(seeked, 0.25), {
        seekSeconds: 0.25,
        golden: false,
    });
    assert.deepEqual(resolvePose({}, undefined), {
        seekSeconds: undefined,
        golden: true,
    });
    assert.deepEqual(resolvePose({}, 2), { seekSeconds: 2, golden: false });
});

test("parses the parity flag set", () => {
    const parsed = parseParityArguments([
        "--backend",
        "GPU",
        "--seek",
        "1.5",
        "--no-fail",
    ]);
    assert.equal(parsed.backend, "sdl_gpu");
    assert.equal(parsed.seekSeconds, 1.5);
    assert.ok(parsed.noFail);
    assert.ok(!parsed.recaptureReference);
    assert.equal(parseParityArguments([]).backend, undefined);
    assert.equal(
        parseParityArguments(["--runs", "3", "--single-sample"]).runs,
        3,
    );
    assert.ok(parseParityArguments(["--geometry"]).geometry);
});

test("refuses the deleted parity flags", () => {
    // bblitec requires a GPU: there is no SDL_Renderer fallback to
    // measure, so the flag that selected one is an error rather than a
    // silently ignored no-op. Both backends are measured by default, so
    // the differential flag is gone too, and BBLITE_NATIVE_EXE replaced
    // the per-command executable flag.
    for (const flag of ["--cpu", "--gpu", "--differential", "--exe"]) {
        assert.throws(
            () => parseParityArguments([flag]),
            new RegExp(`Unknown parity argument '${flag}'`),
        );
    }
    assert.throws(
        () => parseParityArguments(["--backend", "cpu"]),
        /parity: --backend must be sdl_gpu\|dawn\|both \(got 'cpu'\)/,
    );
});

test("refuses parity flag combinations that would measure something else", () => {
    const refusals: Array<[string[], RegExp]> = [
        [
            ["--runs", "3", "--geometry"],
            /--runs and --geometry are separate modes/,
        ],
        [
            ["--geometry", "--attribute"],
            /--geometry and --attribute are separate modes/,
        ],
        [["--single-sample"], /--single-sample is a stability measurement/],
        [["--runs", "1"], /--runs must be an integer >= 2 \(got '1'\)/],
        [["--runs", "many"], /--runs must be an integer >= 2/],
        [
            ["--runs", "2", "--without", "ground"],
            /--runs does not compose with --without/,
        ],
        [
            ["--runs", "2", "--recapture-reference"],
            /--runs does not compose with --recapture-reference/,
        ],
        [
            ["--geometry", "--no-fail"],
            /--geometry does not compose with --no-fail/,
        ],
        [
            ["--attribute", "--without", "ground"],
            /--attribute does not compose with --without/,
        ],
        [
            ["--without", "ground", "--recapture-reference"],
            /--without does not compose with --recapture-reference/,
        ],
        [
            ["--without", "sky"],
            /--without must be ground\|background \(got 'sky'\)/,
        ],
        [
            ["--seek", "2", "--recapture-reference"],
            /--seek does not compose with --recapture-reference/,
        ],
        [
            ["--actual", "native.png"],
            /--actual measures one pre-rendered image/,
        ],
        [
            ["--actual", "native.png", "--backend", "both"],
            /--actual measures one pre-rendered image/,
        ],
    ];
    for (const [flags, message] of refusals) {
        assert.throws(
            () => parseParityArguments(flags),
            message,
            flags.join(" "),
        );
    }
    assert.equal(
        parseParityArguments(["--actual", "native.png", "--backend", "dawn"])
            .actual,
        "native.png",
    );
});

test("parseFlags supports repeatable multiple flags, single-dash aliases and usageFromSpec rendering", () => {
    const spec = {
        value: ["--out"],
        multiple: ["--module"],
        boolean: ["--verbose"],
        alias: { "-o": "--out", "-m": "--module", "-v": "--verbose" },
    };
    const parsed = parseFlags(
        ["-m", "alpha", "--module", "beta", "-o", "out.json", "-v"],
        spec,
        "bake",
    );
    assert.deepEqual(parsed.multiValues.get("--module"), ["alpha", "beta"]);
    assert.equal(parsed.values.get("--out"), "out.json");
    assert.ok(parsed.flags.has("--verbose"));
    assert.equal(
        usageFromSpec(spec),
        "[--out|-o <value>] [--module|-m <value>...] [--verbose|-v]",
    );
    assert.throws(
        () => parseFlags(["--module"], spec, "bake"),
        /--module requires a value/,
    );
});

test("hasHelpFlag recognizes --help/-h outside value slots and skips value arguments", () => {
    const spec = {
        value: ["--term", "--wgsl"],
        multiple: ["--module"],
        alias: { "-m": "--module" },
    };
    assert.equal(hasHelpFlag(["--help"], spec), true);
    assert.equal(hasHelpFlag(["-h"], spec), true);
    assert.equal(hasHelpFlag(["scene1", "--help"], spec), true);
    assert.equal(hasHelpFlag(["scene1", "--term", "foo", "-h"], spec), true);
    assert.equal(hasHelpFlag(["scene1", "--term", "-h"], spec), false);
    assert.equal(hasHelpFlag(["scene1", "--term", "--help"], spec), false);
    assert.equal(hasHelpFlag(["-m", "-h"], spec), false);
    assert.equal(hasHelpFlag(["-m", "alpha", "-h"], spec), true);
});

test("mergeFlagSpecs and flagsOutsideSpec drive multi-mode flag grammars from one table", () => {
    const modeA = {
        value: ["--backend", "--seek"],
        boolean: ["--keep"],
        alias: { "--out": "--seek" },
        positionals: 1,
    };
    const modeB = {
        value: ["--seek", "--size"],
        multiple: ["--module"],
        boolean: ["--uniforms"],
        positionals: 2,
    };
    const merged = mergeFlagSpecs([modeA, modeB]);
    assert.deepEqual(merged, {
        value: ["--backend", "--seek", "--size"],
        multiple: ["--module"],
        boolean: ["--keep", "--uniforms"],
        alias: { "--out": "--seek" },
        positionals: 2,
    });
    const parsed = parseFlags(
        ["scene1", "--backend", "dawn", "--uniforms", "--module", "m"],
        merged,
        "diff",
    );
    assert.deepEqual(flagsOutsideSpec(parsed, modeB), ["--backend"]);
    assert.deepEqual(flagsOutsideSpec(parsed, modeA), [
        "--module",
        "--uniforms",
    ]);
});

test("isOwnedBuildTree recognizes active Android and iOS build trees for registered scenes", () => {
    const nativeRoot = resolve("native");
    const ownedBuilds = new Set([resolve(nativeRoot, "build-scene1-release")]);
    const sceneIds = ["scene1"];
    assert.equal(
        isOwnedBuildTree(
            resolve(nativeRoot, "build-scene1-release"),
            nativeRoot,
            ownedBuilds,
            sceneIds,
        ),
        true,
    );
    assert.equal(
        isOwnedBuildTree(
            resolve(nativeRoot, "build-scene1-android-arm64-v8a"),
            nativeRoot,
            ownedBuilds,
            sceneIds,
        ),
        true,
    );
    assert.equal(
        isOwnedBuildTree(
            resolve(nativeRoot, "build-scene1-ios-iphonesimulator-arm64-dawn"),
            nativeRoot,
            ownedBuilds,
            sceneIds,
        ),
        true,
    );
    for (const orphan of [
        resolve(nativeRoot, "build-scene1-android-"),
        resolve(nativeRoot, "build-scene1-ios-"),
        resolve(nativeRoot, "build-scene10-android-arm64-v8a"),
        resolve(nativeRoot, "build-unknown-ios-iphoneos-arm64-dawn"),
        resolve("other", "build-scene1-android-arm64-v8a"),
    ]) {
        assert.equal(
            isOwnedBuildTree(orphan, nativeRoot, ownedBuilds, sceneIds),
            false,
            orphan,
        );
    }
});

test("strayDistDirectories finds stray dist-* directories while skipping dist, links and the active script tree", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-stray-dist-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const kept = join(root, "dist");
    const staleA = join(root, "dist-old");
    const staleB = join(root, "dist-running");
    const target = join(root, "link-target");
    for (const directory of [kept, staleA, staleB, target]) {
        mkdirSync(directory, { recursive: true });
    }
    symlinkSync(
        target,
        join(root, "dist-linked"),
        process.platform === "win32" ? "junction" : "dir",
    );
    const activeScript = join(staleB, "src", "scene-command.js");
    assert.deepEqual(strayDistDirectories(root, activeScript), [
        resolve(staleA),
    ]);
});

test("supersededVcpkgInstalls selects only non-link hashed installs whose hash differs from active", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-vcpkg-clean-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const activeHash = "fedcba987654";
    const active = join(root, `dev-${activeHash}`);
    const staleA = join(root, "dev-0123456789ab");
    const staleB = join(root, "release-abcdef012345");
    const nonHashed = join(root, "manual-install");
    const target = join(root, "external-target");
    for (const directory of [active, staleA, staleB, nonHashed, target]) {
        mkdirSync(directory, { recursive: true });
    }
    symlinkSync(
        target,
        join(root, "dev-999999999999"),
        process.platform === "win32" ? "junction" : "dir",
    );
    assert.deepEqual(supersededVcpkgInstalls(root, activeHash), [
        resolve(staleA),
        resolve(staleB),
    ]);
});
