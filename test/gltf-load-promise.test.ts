import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

test("settled glTF promises allocate no wrapper storage and retain values and rejection identities", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) return t.skip("Native fixture compiler unavailable.");
    const directory = resolve("artifacts", "gltf-load-promise");
    mkdirSync(directory, { recursive: true });
    const executable = resolve(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        `/Fo${directory}\\`,
        `/Fe${executable}`,
        resolve("test", "fixtures", "gltf-load-promise-check.cpp"),
    ]);
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "");
});
