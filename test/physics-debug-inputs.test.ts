import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    physicsBulletSiblingSources,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();
test(
    "debug descriptor transport retains source constructor inputs before solver adaptation",
    { skip: !tools },
    () => {
        const output = resolve("artifacts/physics-debug-inputs");
        mkdirSync(output, { recursive: true });
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(tools!, [
            "/DBBLITE_PHYSICS_VIEWER=1",
            "/O2",
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            "/I",
            "native/src",
            `/external:I${join(nativeFixtureVcpkgRoot, "include/bullet")}`,
            "test/fixtures/physics-debug-inputs-check.cpp",
            ...physicsBulletSiblingSources,
            "/link",
            `/LIBPATH:${join(nativeFixtureVcpkgRoot, "lib")}`,
            "BulletDynamics.lib",
            "BulletCollision.lib",
            "LinearMath.lib",
        ]);
        assert.match(
            execFileSync(executable, {
                encoding: "utf8",
                env: {
                    ...tools!.environment,
                    PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools!.environment.PATH ?? ""}`,
                },
            }),
            /physics-debug-inputs: ok/,
        );
    },
);
