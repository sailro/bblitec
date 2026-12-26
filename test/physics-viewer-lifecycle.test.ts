import assert from "node:assert/strict";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runGeneratedPhysicsFixture,
} from "./native-fixture.js";
const tools = optionalNativeFixtureTools();

test(
    "native viewer preserves membership, node pose, line topology and retained hook lifetime",
    { skip: !tools },
    () => {
        assert.match(
            runGeneratedPhysicsFixture(tools!, "physics-viewer-lifecycle", [
                "physics:world",
                "physics:viewer",
                "scene:remove",
            ]),
            /physics-viewer-lifecycle: ok/,
        );
    },
);
