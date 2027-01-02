import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
    writePinnedDepthState,
} from "./native-fixture.js";

test("SDL text uniform writes preserve captured group identity and untouched lanes", (t) => {
    const tools = optionalNativeFixtureTools();
    if (!tools) {
        t.skip(
            "A native fixture compiler and installed SDL headers are required.",
        );
        return;
    }
    const output = resolve("artifacts/test-text-sdl-resources");
    const includes = join(output, "include");
    writePinnedDepthState(includes);
    const executable = join(output, "check.exe");
    runNativeFixtureCompiler(tools, [
        "/DBBLITE_VISUAL_CAPTURE=0",
        `/I${resolve("native/src")}`,
        `/I${includes}`,
        resolve("test/fixtures/text-sdl-resources-check.cpp"),
        `/Fe:${executable}`,
        `/Fo:${join(output, "check.obj")}`,
        "/link",
        `/LIBPATH:${join(nativeFixtureVcpkgRoot, "lib")}`,
        "SDL3.lib",
    ]);
    assert.equal(
        execFileSync(executable, {
            encoding: "utf8",
            env: {
                ...process.env,
                PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${process.env.PATH ?? ""}`,
            },
        }),
        "",
    );
});
