import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { SplatLowerer } from "../src/lowering/splat-lowerer.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);
test(
    "splat PAL updates reuse payloads, sort after a successful upload and keep a pick's matrices apart",
    { skip: !nativeTools },
    () => {
        const output = resolve("artifacts/splat-pal-update");
        const headers = join(output, "bblite/upstream");
        mkdirSync(headers, { recursive: true });
        const context = new LoweringContext();
        const lowerer = new SplatLowerer(context);
        const geometry = lowerer.lowerGeometry();
        const sort = lowerer.lowerSort();
        writeFileSync(join(headers, "splat_geometry.hpp"), geometry.header);
        writeFileSync(join(headers, "splat_sort.hpp"), sort.header);
        writeFileSync(
            join(headers, "pinned_world_transform.hpp"),
            pinnedWorldTransformHeader(context),
        );
        writeFileSync(join(output, "splat_sort.cpp"), sort.source);
        const native = (name: string): string =>
            readFileSync(`native/src/${name}`, "utf8");
        const shared = native("pal_gpu_splats.hpp");
        const dawnShared = native("pal_dawn_shared.hpp");
        writeFileSync(
            join(output, "pal_update.hpp"),
            [
                readFileSync("test/fixtures/gpu-writer-recorder.hpp", "utf8"),
                cppRecord(shared, "struct SplatPassState {"),
                cppFunction(
                    shared,
                    "inline SplatPassState create_splat_pass_state(",
                ),
                cppFunction(
                    shared,
                    "template <class Pass, class Writer> void sync_splat_data(",
                ),
                cppFunction(
                    shared,
                    "inline upstream::SplatUniforms pack_splat_uniforms(",
                ),
                cppFunction(
                    shared,
                    "inline upstream::SplatUniforms splat_uniforms(",
                ),
                cppFunction(
                    shared,
                    "template <class Pass, class Writer> void update_splat_pass(",
                ),
                cppRecord(shared, "template <class Pass> class SceneSplats {"),
                '#include "passes.hpp"',
                cppRecord(
                    native("pal_sdl_gpu_splat.hpp"),
                    "struct SdlSplatWriter {",
                ),
                // The level write every Dawn byte upload shares.
                cppRecord(dawnShared, "struct DawnTextureLevelWrite {"),
                cppFunction(
                    dawnShared,
                    "inline void write_dawn_texture_level(",
                ),
                cppFunction(
                    native("pal_dawn_splat.hpp"),
                    "inline void write_dawn_splat_texture(",
                ),
                cppRecord(
                    native("pal_dawn_splat.hpp"),
                    "struct DawnSplatWriter {",
                ),
            ].join("\n"),
        );
        writeFileSync(
            join(output, "passes.hpp"),
            readFileSync("test/fixtures/splat-pal-update-passes.hpp"),
        );
        const source = join(output, "check.cpp");
        writeFileSync(
            source,
            readFileSync("test/fixtures/splat-pal-update-check.cpp"),
        );
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(nativeTools!, [
            "/O2",
            "/I",
            output,
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            source,
            join(output, "splat_sort.cpp"),
        ]);
        assert.match(
            execFileSync(executable, { encoding: "utf8" }),
            /splat-pal-update: ok/,
        );
    },
);
