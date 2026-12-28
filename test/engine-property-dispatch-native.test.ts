import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

test("an engine object held as a value stores each property as its typed store does, or refuses naming it", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    const directory = resolve("artifacts/engine-property-dispatch-check");
    mkdirSync(directory, { recursive: true });
    const executable = resolve(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        "/DBBLITE_SCENE_NODE_TRANSFORMS=0",
        resolve("test/fixtures/engine-property-dispatch-check.cpp"),
        `/Fo${directory}/`,
        `/Fe${executable}`,
    ]);
    const result = spawnSync(executable, {
        encoding: "utf8",
        timeout: 20000,
        env: tools.environment,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "ok");
});
