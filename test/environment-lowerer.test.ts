import test from "node:test";
import { EnvironmentLowerer } from "../src/lowering/environment-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import assert from "node:assert/strict";
import { UpstreamSourceStore } from "../src/upstream-source.js";
import ts from "typescript";
import { doctoredContext } from "./doctored-store.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** A doctored store replacing every occurrence in each listed module. */
class ReplaceAllStore extends UpstreamSourceStore {
    private edits: ReadonlyMap<string, readonly [string, string]> | undefined;
    private readonly doctoredFiles = new Map<string, ts.SourceFile>();

    public withEdits(
        edits: ReadonlyMap<string, readonly [string, string]>,
    ): this {
        this.edits = edits;
        return this;
    }

    public override getSource(modulePath: string): string {
        const source = super.getSource(modulePath);
        const edit = this.edits?.get(modulePath.replace(/\\/g, "/"));
        if (!edit) return source;
        assert.ok(
            source.includes(edit[0]),
            `the pinned source ${modulePath} no longer contains '${edit[0]}'`,
        );
        return source.replaceAll(edit[0], edit[1]);
    }

    public override getSourceFile(modulePath: string): ts.SourceFile {
        const normalized = modulePath.replace(/\\/g, "/");
        if (!this.edits?.has(normalized)) {
            return super.getSourceFile(modulePath);
        }
        const cached = this.doctoredFiles.get(normalized);
        if (cached) return cached;
        const file = ts.createSourceFile(
            normalized,
            this.getSource(normalized),
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        this.doctoredFiles.set(normalized, file);
        return file;
    }
}

function replaceAllContext(
    edits: readonly (readonly [
        modulePath: string,
        needle: string,
        replacement: string,
    ])[],
): LoweringContext {
    return new LoweringContext(
        new ReplaceAllStore().withEdits(
            new Map(edits.map(([mod, a, b]) => [mod, [a, b] as const])),
        ),
    );
}

test("the environment defaults header states the pinned defaults", () => {
    const lowerer = new EnvironmentLowerer(new LoweringContext());
    const defaults = lowerer.extractDefaults();
    assert.equal(defaults.enableNoise, true);
    assert.equal(defaults.groundSize, 15);
    assert.equal(defaults.skyboxSize, 20);
    assert.ok(Math.abs(defaults.primaryColor[0] - 0.08697355964132344) < 1e-12);
    assert.ok(Math.abs(defaults.primaryColor[1] - 0.08697355964132344) < 1e-12);
    assert.ok(Math.abs(defaults.primaryColor[2] - 0.2122208331110881) < 1e-12);

    const header = lowerer.lowerDefaultsHeader();
    assert.match(header, /struct EnvironmentDefaults \{/);
    assert.match(header, /bool enable_noise = true;/);
    assert.match(header, /double ground_size = 15\.0;/);
    assert.match(header, /double skybox_size = 20\.0;/);
    assert.match(header, /void apply_environment_defaults\(/);

    const envAdapter = lowerer.lowerLoaderAdapter({
        loadEnvironment: true,
        ddsBackground: true,
    }).source;
    assert.match(
        envAdapter,
        /#include <bblite\/upstream\/environment_defaults\.hpp>/,
    );
    assert.match(envAdapter, /apply_environment_defaults\(/);

    const hdrAdapter = lowerer.lowerHdrLoaderAdapter().source;
    assert.match(
        hdrAdapter,
        /#include <bblite\/upstream\/environment_defaults\.hpp>/,
    );
    assert.match(hdrAdapter, /apply_environment_defaults\(/);
});

test("changed pinned environment defaults reach the header and diverging ones refuse", () => {
    // 1. enableNoise across all 3 modules
    const noNoiseHeader = new EnvironmentLowerer(
        replaceAllContext([
            [
                "src/material/pbr/background-ground.ts",
                "enableNoise = true",
                "enableNoise = false",
            ],
            [
                "src/material/pbr/background-dds-skybox.ts",
                "enableNoise = true",
                "enableNoise = false",
            ],
            [
                "src/material/pbr/background-dds-environment.ts",
                "const enableNoise = options.enableNoise ?? true;",
                "const enableNoise = options.enableNoise ?? false;",
            ],
        ]),
    ).lowerDefaultsHeader();
    assert.match(noNoiseHeader, /bool enable_noise = false;/);

    assert.throws(
        () =>
            new EnvironmentLowerer(
                doctoredContext(
                    "src/material/pbr/background-ground.ts",
                    "enableNoise = true",
                    "enableNoise = false",
                ),
            ).extractDefaults(),
        /diverged/i,
    );

    // 2. groundSize and skyboxSize in scene-size.ts
    const resizedHeader = new EnvironmentLowerer(
        replaceAllContext([
            [
                "src/material/pbr/scene-size.ts",
                "groundSize: 15",
                "groundSize: 24",
            ],
        ]),
    );
    assert.throws(() => resizedHeader.extractDefaults(), /diverged/i);

    const syncedSizes = new EnvironmentLowerer(
        new LoweringContext(
            new (class extends UpstreamSourceStore {
                public override getSource(modulePath: string): string {
                    const source = super.getSource(modulePath);
                    if (modulePath !== "src/material/pbr/scene-size.ts") {
                        return source;
                    }
                    return source
                        .replaceAll("groundSize: 15", "groundSize: 24")
                        .replaceAll(
                            "let groundSize = 15;",
                            "let groundSize = 24;",
                        )
                        .replaceAll(
                            "userSkyboxSize ?? 20",
                            "userSkyboxSize ?? 32",
                        );
                }
                public override getSourceFile(
                    modulePath: string,
                ): ts.SourceFile {
                    if (modulePath !== "src/material/pbr/scene-size.ts") {
                        return super.getSourceFile(modulePath);
                    }
                    return ts.createSourceFile(
                        modulePath,
                        this.getSource(modulePath),
                        ts.ScriptTarget.Latest,
                        true,
                        ts.ScriptKind.TS,
                    );
                }
            })(),
        ),
    ).lowerDefaultsHeader();
    assert.match(syncedSizes, /double ground_size = 24\.0;/);
    assert.match(syncedSizes, /double skybox_size = 32\.0;/);

    // 3. primaryColor across load-env.ts, load-hdr.ts, and background-dds-environment.ts
    const oldRgb =
        "[0.08697355964132344, 0.08697355964132344, 0.2122208331110881]";
    const newRgb = "[0.25, 0.5, 0.75]";
    const recolored = new EnvironmentLowerer(
        replaceAllContext([
            ["src/loader-env/load-env.ts", oldRgb, newRgb],
            ["src/loader-hdr/load-hdr.ts", oldRgb, newRgb],
            ["src/material/pbr/background-dds-environment.ts", oldRgb, newRgb],
        ]),
    ).lowerDefaultsHeader();
    assert.match(recolored, /0\.25f,\s*0\.5f,\s*0\.75f/);

    assert.throws(
        () =>
            new EnvironmentLowerer(
                doctoredContext("src/loader-env/load-env.ts", oldRgb, newRgb),
            ).extractDefaults(),
        /diverged/i,
    );
});

test("the runtime EnvironmentState carries no Babylon Lite background defaults", () => {
    const runtime = readFileSync(
        resolve("native/include/bblite/runtime.hpp"),
        "utf8",
    );
    const start = runtime.indexOf("struct EnvironmentState {");
    assert.ok(start >= 0, "expected struct EnvironmentState in runtime.hpp");
    const end = runtime.indexOf("\n};", start);
    assert.ok(end > start, "expected terminated struct EnvironmentState");
    const block = runtime.slice(start, end);
    assert.match(block, /bool enable_noise = false;/);
    assert.match(block, /double ground_size = 0\.0;/);
    assert.match(block, /double skybox_size = 0\.0;/);
    assert.match(block, /Color3 primary_color\{\};/);
    assert.doesNotMatch(block, /15\.0/);
    assert.doesNotMatch(block, /20\.0/);
    assert.doesNotMatch(block, /0\.08697/);
});
