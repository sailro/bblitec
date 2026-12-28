import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import {
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);

test(
    "a camera's vector and a scene's image processing read whole write their own record",
    { skip: !tools },
    () => {
        const features = ["camera:arc-rotate", "renderer:scene"];
        const folder = resolve("artifacts/engine-record-views-check");
        rmSync(join(folder, "upstream"), { recursive: true, force: true });
        mkdirSync(folder, { recursive: true });
        emitUpstreamGenerated(folder, features);
        assert.match(
            runNativeFixture(tools!, "engine-record-views-check", {
                flags: ["/DSDL_STATIC_LIB", ...irRuntimeMacroFlags(features)],
                includes: [
                    join(folder, "upstream/include"),
                    join(folder, "upstream/src"),
                ],
                // The engine factory's unit needs the platform layer.
                sources: [
                    "native/src/pal_gpu_shared.cpp",
                    "native/src/pal_gpu_images.cpp",
                    ...readdirSync(join(folder, "upstream/src"))
                        .filter(
                            (unit) =>
                                unit.endsWith(".cpp") && unit !== "engine.cpp",
                        )
                        .map((unit) => join(folder, "upstream/src", unit)),
                ],
            }),
            /engine-record-views-check: ok/,
        );
    },
);
