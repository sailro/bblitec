import assert from "node:assert/strict";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runGeneratedPhysicsFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

test(
    "generated physics follows engine ownership across teardown and retained callbacks",
    { skip: !tools },
    () => {
        // The fixture migrates a body between regions, which is the
        // floating-origin module's arm.
        const result = runGeneratedPhysicsFixture(tools!, "physics-lifetime", [
            "physics:world",
            "physics:floating-origin",
        ]);
        assert.match(result, /physics-lifetime-check: ok/);
    },
);

test(
    "a body reads its node's rotation and bounds as the pin does, and its pose replaces a raw matrix",
    { skip: !tools },
    () => {
        assert.match(
            runGeneratedPhysicsFixture(tools!, "physics-node-records", [
                "physics:world",
            ]),
            /physics-node-records-check: ok/,
        );
    },
);
