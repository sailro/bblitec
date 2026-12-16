import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

test("structured worker messages preserve isolated graphs and exclusive transfer", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    for (const [fixture, webObjects] of [
        ["worker-clone-types", 0],
        ["worker-clone", 0],
        ["worker-clone", 1],
    ] as const) {
        const directory = resolve(
            "artifacts",
            `${fixture}-check`,
            String(webObjects),
        );
        mkdirSync(directory, { recursive: true });
        const executable = resolve(directory, "check.exe");
        runNativeFixtureCompiler(tools, [
            `/DBBLITE_WEB_OBJECTS=${webObjects}`,
            resolve(`test/fixtures/${fixture}-check.cpp`),
            `/Fo${directory}/`,
            `/Fe${executable}`,
        ]);
        execFileSync(executable, { stdio: "pipe", timeout: 15000 });
    }
});
