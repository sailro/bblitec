import assert from "node:assert/strict";
import test from "node:test";
import {
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runSceneCoreFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);

test(
    "a camera's vector and a scene's image processing read whole write their own record",
    { skip: !tools },
    () => {
        const features = ["camera:arc-rotate", "renderer:scene"] as const;
        assert.match(
            runSceneCoreFixture(tools!, "engine-record-views-check", features, {
                flags: irRuntimeMacroFlags(features),
            }),
            /engine-record-views-check: ok/,
        );
    },
);
