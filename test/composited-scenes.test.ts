import assert from "node:assert/strict";
import test from "node:test";
import {
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runSceneCoreFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);

test(
    "a frame draws the scenes its surfaces keep and those that draw offscreen, in registration order",
    { skip: !tools },
    () => {
        const features = ["camera:arc-rotate", "renderer:scene"] as const;
        assert.match(
            runSceneCoreFixture(tools!, "composited-scenes-check", features, {
                flags: ["/UNDEBUG", ...irRuntimeMacroFlags(features)],
            }),
            /composited-scenes-check: ok/,
        );
    },
);
