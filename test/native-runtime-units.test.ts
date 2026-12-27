import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { PickingLowerer } from "../src/lowering/picking-lowerer.js";
import { pinnedNormalizeVec3Header } from "../src/lowering/pinned-normalize-vec3.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixture,
    sharedGpuSource,
    type NativeFixtureOptions,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

/** An empty folder of the fixture's own, which no earlier run wrote. */
function emptyFolder(name: string): string {
    const folder = resolve("artifacts", name);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    return folder;
}

// Fixtures of the runtime and the PAL alone: each asserts, and prints nothing or `<name>: ok`.
const fixtures: readonly {
    readonly name: string;
    readonly checks: string;
    readonly options?: () => NativeFixtureOptions;
}[] = [
    {
        name: "custom-event-loop-check",
        checks: "custom dispatch reports listener errors without interleaving microtasks and retains mutation semantics",
        options: () => ({ flags: ["/DBBLITE_WORKERS=1"] }),
    },
    {
        name: "gpu-adapter-host-check",
        checks: "adapter host absence and metadata errors settle on the owner realm",
        options: () => ({ flags: ["/DBBLITE_WORKERS=1"] }),
    },
    {
        name: "js-cycles-check",
        checks: "cycle collection preserves live aliases and releases unreachable container graphs",
        options: () => ({ flags: ["/O2"] }),
    },
    {
        name: "js-callback/csm-subscription-check",
        checks: "CSM disposal releases captures and tolerates dispatch and owner destruction",
        options: () => ({ flags: ["/DBBLITE_SHADOWS_CSM=1"] }),
    },
    ...[0, 1].map((workers) => ({
        name: "js-callback/dom-event-check",
        checks: `DOM phases and listener ownership with BBLITE_WORKERS=${workers}`,
        options: () => ({
            variant: `workers-${workers}`,
            flags: [`/DBBLITE_WORKERS=${workers}`],
        }),
    })),
    {
        name: "js-callback/retained-callback-check",
        checks: "retained callback snapshots preserve mutable state and survive self-disposal",
    },
    {
        name: "js-callback/typed-array-boundary-check",
        checks: "native numeric producers and typed-array fill/slice retain their ownership rules",
    },
    {
        name: "js-callback/gamepad-check",
        checks: "virtual controller buttons/axes and UI keyboard bubbling use the platform bridge",
        options: () => ({
            flags: ["/DBBLITE_HAS_GAMEPAD=1"],
            libraries: ["SDL3.lib"],
            env: { SDL_VIDEODRIVER: "dummy" },
        }),
    },
    {
        name: "selector-text-check",
        checks: "run-time selector text parses as CSS does and throws the browser's errors",
    },
    {
        name: "native-texture-key-check",
        checks: "stored texture collection keys retain each producer's object identity",
    },
    {
        name: "js-json/js-json-storage-check",
        checks: "the native JSON bridge and storage PAL hold their contract",
        options: () => ({
            sources: [
                "test/fixtures/js-json/pal-environment-stub.cpp",
                "native/src/pal_storage.cpp",
            ],
            libraries: ["SDL3.lib"],
            // Never the user's own preference directory.
            env: { BBLITE_LOCAL_STORAGE_ROOT: emptyFolder("js-json-storage") },
        }),
    },
    {
        name: "js-file/browser-file-check",
        checks: "native Blob, object URL, picker, File.text, and atomic IO hold",
        options: () => ({
            flags: ["/DBBLITE_HAS_UI=1", "/DBBLITE_HAS_BROWSER_FILE=1"],
            args: [emptyFolder("browser-file")],
        }),
    },
    {
        name: "js-file/browser-file-pal-check",
        checks: "the file PAL selects and saves through its dialogs without retained UI",
        options: () => ({
            flags: [
                "/DBBLITE_HAS_UI=0",
                "/DBBLITE_HAS_BROWSER_FILE=1",
                "/DBBLITE_PHYSICS_VIEWER=1",
            ],
            sources: ["native/src/pal_file.cpp"],
            libraries: ["SDL3.lib"],
            args: [emptyFolder("browser-file-pal")],
        }),
    },
    {
        name: "picking-info-check",
        checks: "a pick's result keeps its identity and reads the live engine it was made on",
        options: () => {
            const context = new LoweringContext();
            return {
                flags: ["/DBBLITE_HAS_PICKING=1"],
                files: {
                    "picking.cpp": new PickingLowerer(context).lower(
                        false,
                        true,
                    ).source,
                    "bblite/upstream/pinned_normalize_vec3.hpp":
                        pinnedNormalizeVec3Header(context),
                    "bblite/upstream/camera_math.hpp":
                        "#pragma once\n#include <bblite/runtime.hpp>\nnamespace bbl::upstream { inline Vec3d camera_position(const CameraRecord&) { return {}; } }\n",
                    "bblite/upstream/renderer_plan.hpp":
                        "#pragma once\n#include <bblite/runtime.hpp>\nnamespace bbl::upstream { std::array<float, 16> mesh_world_matrix(const Engine&, const MeshRecord&); }\n",
                },
            };
        },
    },
    {
        name: "render-function-conductor-check",
        checks: "the conductor runs a replaced frame function between the frame's RAF phases",
        options: () => ({
            files: {
                "dispatch.hpp": [
                    "void run_animation_frame_callbacks(Engine& engine)",
                    "std::optional<double> begin_animation_turn(",
                    "void finish_animation_turn(Engine& engine)",
                    "void finish_frame(Engine& engine)",
                ]
                    .map((signature) =>
                        cppFunction(sharedGpuSource(), signature),
                    )
                    .join("\n"),
            },
        }),
    },
];
for (const { name, checks, options } of fixtures)
    test(checks, { skip: !tools }, () => {
        const printed = runNativeFixture(tools!, name, options?.()).trim();
        if (printed !== "") assert.match(printed, /: ok$/);
    });

test(
    "the canvas encoder gives the browser's data: URLs, types and JPEG quality",
    { skip: !tools },
    () => {
        const lines = new Map(
            runNativeFixture(tools!, "canvas-data-url-check", {
                flags: ["/DBBLITE_HAS_IMAGE_DECODER=1"],
                sources: ["native/src/pal_image.cpp"],
                libraries: ["SDL3.lib", "SDL3_image.lib"],
            })
                .trim()
                .split(/\r?\n/)
                .map((line) => [
                    line.slice(0, line.indexOf(" ")),
                    line.slice(line.indexOf(" ") + 1),
                ]),
        );
        const pixels = (label: string): number[] =>
            lines.get(label)!.split(" ").slice(2, -1).map(Number);
        // PNG keeps straight alpha exactly; an unknown type is PNG.
        assert.match(lines.get("png")!, /^data:image\/png;base64, 3x2 /);
        assert.deepEqual(
            pixels("png"),
            [
                255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255,
                255, 0, 0, 0, 255, 128, 128, 128, 255,
            ],
        );
        assert.match(lines.get("unknown")!, /^data:image\/png;base64, /);
        // JPEG (any case) composites onto black and is opaque.
        assert.match(lines.get("jpeg")!, /^data:image\/jpeg;base64, 3x2 /);
        const jpeg = pixels("jpeg");
        assert.ok(
            jpeg
                .filter((_, index) => index % 4 === 3)
                .every((alpha) => alpha === 255),
        );
        assert.ok(
            jpeg[8]! + jpeg[9]! + jpeg[10]! < 40,
            `transparent blue on black: ${jpeg.slice(8, 11).join(" ")}`,
        );
        // Out of range and absent qualities take the default 0.92; a lower one encodes less.
        assert.equal(lines.get("default"), lines.get("explicit"));
        assert.equal(lines.get("outside"), lines.get("explicit"));
        assert.notEqual(lines.get("low"), lines.get("explicit"));
        assert.equal(lines.get("empty"), "data:,");
    },
);
