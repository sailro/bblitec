import assert from "node:assert/strict";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

test(
    "a clustered container packs its lights' own vectors and the arrays a program shares with them",
    { skip: !tools },
    () => {
        assert.match(
            runNativeFixture(tools!, "clustered-lights-check", {
                upstream: {
                    features: [
                        "core",
                        "camera:arc-rotate",
                        "camera:view-projection",
                        "camera:world-matrix-version",
                        "light:clustered",
                    ],
                    sources: [
                        "camera_arc_rotate.cpp",
                        "camera_controls.cpp",
                        "camera_math.cpp",
                        "clustered_light.cpp",
                        "renderer_plan.cpp",
                    ],
                },
            }),
            /clustered-lights-check: ok/,
        );
    },
);
