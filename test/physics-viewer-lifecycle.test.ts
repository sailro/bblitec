import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import {
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    physicsBulletSiblingSources,
    runNativeFixtureCompiler,
} from "./native-fixture.js";
const tools = optionalNativeFixtureTools();

test(
    "native viewer preserves membership, node pose, line topology and retained hook lifetime",
    { skip: !tools },
    () => {
        const output = resolve("artifacts/physics-viewer-lifecycle");
        mkdirSync(output, { recursive: true });
        emitUpstreamGenerated(output, [
            "core",
            "camera:free",
            "renderer:scene",
            "physics:world",
            "physics:viewer",
            "scene:remove",
        ]);
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(tools!, [
            "/O2",
            "/DBBLITE_PHYSICS_VIEWER=1",
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            "/I",
            "native/src",
            "/I",
            join(output, "upstream/include"),
            "/I",
            join(output, "upstream/src"),
            `/external:I${join(nativeFixtureVcpkgRoot, "include/bullet")}`,
            "test/fixtures/physics-viewer-lifecycle-check.cpp",
            ...physicsBulletSiblingSources,
            join(output, "upstream/src/scene_core.cpp"),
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
            /physics-viewer-lifecycle: ok/,
        );
    },
);
